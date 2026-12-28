(function () {
  "use strict";

  const STORAGE_WATCHED = "iigor_watched_v1";
  const STORAGE_LAST_EP = "iigor_last_ep_v1";

  /**
   * Parses any VK Video input into clean embedUrl and watchUrl:
   * - Full <iframe src="https://vk.ru/video_ext.php?..."></iframe>
   * - Direct embed URL: https://vk.ru/video_ext.php?oid=...&id=...&hash=...
   * - Standard URL: https://vkvideo.ru/video1117790_456239040?list=...&t=5m39s
   * - Short URL: https://vk.ru/video1117790_456239040
   */
  function parseVkUrl(input, autoplay) {
    if (!input || typeof input !== "string") {
      return { embedUrl: "", watchUrl: "" };
    }

    let raw = input.trim();

    // Extract src="..." if user pasted a full <iframe> snippet
    const iframeMatch = raw.match(/src=["']([^"']+)["']/i);
    if (iframeMatch) {
      raw = iframeMatch[1].replace(/&amp;/g, "&");
    }

    let oid = "";
    let id = "";
    let hash = "";
    let list = "";

    // Try video_ext.php?oid=...&id=...
    if (/video_ext\.php/i.test(raw)) {
      try {
        const u = new URL(raw);
        oid = u.searchParams.get("oid") || "";
        id = u.searchParams.get("id") || "";
        hash = u.searchParams.get("hash") || "";
      } catch (_) {
        // Fallback regex below
      }
    }

    // Try standard /video{oid}_{id}
    if (!oid || !id) {
      const m = raw.match(/video(-?\d+)_(\d+)/i);
      if (m) {
        oid = m[1];
        id = m[2];
      }
      try {
        const u = new URL(raw);
        list = u.searchParams.get("list") || "";
        if (!hash) hash = u.searchParams.get("hash") || "";
      } catch (_) {
        // Ignore invalid URL parse
      }
    }

    if (!oid || !id) {
      return { embedUrl: "", watchUrl: raw };
    }

    const embedParams = new URLSearchParams();
    embedParams.set("oid", oid);
    embedParams.set("id", id);
    if (hash) embedParams.set("hash", hash);
    embedParams.set("hd", "2");
    if (autoplay) embedParams.set("autoplay", "1");

    const embedUrl = "https://vk.ru/video_ext.php?" + embedParams.toString();

    let watchUrl = "https://vkvideo.ru/video" + oid + "_" + id;
    if (list) {
      watchUrl += "?list=" + encodeURIComponent(list);
    }

    return { embedUrl, watchUrl };
  }

  // Expose helper for testing/debugging
  if (typeof window !== "undefined") {
    window.parseVkUrl = parseVkUrl;
  }

  if (typeof document === "undefined" || !window.IIGOR_DATA) {
    return;
  }

  const data = window.IIGOR_DATA;
  const readyEpisodes = data.episodes.filter(function (ep) {
    return ep.status === "ready" && ep.vkUrl;
  });
  const mainGridEpisodes = data.episodes.filter(function (ep) {
    return (ep.status === "ready" && ep.vkUrl) || ep.showInMainGrid;
  });
  const upcomingEpisodes = data.episodes.filter(function (ep) {
    return !(ep.status === "ready" && ep.vkUrl) && !ep.showInMainGrid;
  });

  // State
  let watchedSet = loadWatched();
  let currentEpId = resolveInitialEpisode();
  let isPlayerActive = false;
  let toastTimer = null;

  function loadWatched() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_WATCHED) || "[]");
      return new Set(Array.isArray(saved) ? saved : []);
    } catch (_) {
      return new Set();
    }
  }

  function saveWatched() {
    try {
      localStorage.setItem(STORAGE_WATCHED, JSON.stringify(Array.from(watchedSet)));
    } catch (_) {
      // Ignore storage errors in private browsing
    }
  }

  function saveLastEpisode(epId) {
    try {
      localStorage.setItem(STORAGE_LAST_EP, epId);
    } catch (_) {
      // Ignore
    }
  }

  function getLastEpisode() {
    try {
      return localStorage.getItem(STORAGE_LAST_EP) || "";
    } catch (_) {
      return "";
    }
  }

  function parseHashEpisode() {
    const hash = (window.location.hash || "").replace(/^#/, "");
    const m = hash.match(/ep=([a-zA-Z0-9_-]+)/);
    if (m && readyEpisodes.some(function (e) { return e.id === m[1]; })) {
      return m[1];
    }
    return "";
  }

  function resolveInitialEpisode() {
    const fromHash = parseHashEpisode();
    if (fromHash) return fromHash;
    const fromStorage = getLastEpisode();
    if (fromStorage && readyEpisodes.some(function (e) { return e.id === fromStorage; })) {
      return fromStorage;
    }
    return readyEpisodes.length ? readyEpisodes[0].id : "";
  }

  function getEpisodeById(id) {
    return data.episodes.find(function (e) { return e.id === id; }) || null;
  }

  function showToast(message) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.hidden = true;
    }, 2600);
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function isSpecialEpisode(ep) {
    return Boolean(ep && (ep.isSpecial || !ep.number));
  }

  function getEpisodeBadge(ep, uppercase) {
    if (isSpecialEpisode(ep)) {
      return uppercase ? "СПЕЦВЫПУСК" : "Спецвыпуск";
    }
    return (uppercase ? "СЕРИЯ " : "Серия ") + ep.number;
  }

  function getFacadeLabel(ep) {
    if (isSpecialEpisode(ep)) {
      return "Смотреть спецвыпуск · " + ep.title;
    }
    return "Смотреть серию " + ep.number + " · " + ep.title;
  }

  // ==================== RENDER STATIC SECTIONS ====================

  function renderHero() {
    const s = data.series;
    const backdrop = document.getElementById("hero-backdrop");
    if (backdrop && s.heroImage) {
      backdrop.style.backgroundImage = "url('" + s.heroImage + "')";
    }
    document.getElementById("hero-eyebrow").textContent = s.eyebrow;
    document.getElementById("hero-pronunciation").textContent = s.pronunciation;
    document.getElementById("hero-tagline").textContent = s.tagline;

    document.getElementById("nav-ready-count").textContent = String(readyEpisodes.length);
    document.getElementById("nav-upcoming-count").textContent = String(upcomingEpisodes.length);

    const stats = document.getElementById("hero-stats");
    const items = [
      readyEpisodes.length + " серий доступны",
      upcomingEpisodes.length + " в работе",
      "1080p · VK Видео",
      "Режиссёр — Хьюстон"
    ];
    stats.innerHTML = items
      .map(function (txt) {
        return '<span class="hero__stat">' + escapeHtml(txt) + "</span>";
      })
      .join("");
  }

  function updateHeroCta() {
    const label = document.getElementById("hero-play-label");
    const current = getEpisodeById(currentEpId);
    if (!label || !current) return;

    const last = getLastEpisode();
    if (last && last !== readyEpisodes[0].id && current.id === last) {
      label.textContent = "Продолжить: " + current.title;
    } else if (watchedSet.size > 0 && watchedSet.size < readyEpisodes.length) {
      const nextUnwatched = readyEpisodes.find(function (e) { return !watchedSet.has(e.id); });
      if (nextUnwatched) {
        label.textContent = "Смотреть дальше: " + nextUnwatched.title;
        return;
      }
      label.textContent = "Смотреть 1-ю серию";
    } else {
      label.textContent = "Смотреть 1-ю серию";
    }
  }

  function updateWatchProgress() {
    const watchedReadyCount = readyEpisodes.filter(function (e) {
      return watchedSet.has(e.id);
    }).length;
    const el = document.getElementById("watch-progress-text");
    if (el) {
      el.textContent = "Просмотрено: " + watchedReadyCount + " / " + readyEpisodes.length;
    }
    updateHeroCta();
  }

  // ==================== THEATER ====================

  function renderTheater(autoplay) {
    const ep = getEpisodeById(currentEpId) || readyEpisodes[0];
    if (!ep) return;

    currentEpId = ep.id;
    const stage = document.getElementById("player-stage");
    const parsed = parseVkUrl(ep.vkUrl, Boolean(autoplay));

    if (autoplay && parsed.embedUrl) {
      isPlayerActive = true;
      stage.innerHTML =
        '<iframe src="' +
        escapeHtml(parsed.embedUrl) +
        '" title="' +
        escapeHtml("ИИгорь — " + ep.title) +
        '" allow="autoplay; encrypted-media; fullscreen; picture-in-picture; screen-wake-lock;" allowfullscreen></iframe>';
    } else {
      isPlayerActive = false;
      stage.innerHTML =
        '<button type="button" class="player-facade" id="facade-play-btn" aria-label="Запустить серию ' +
        escapeHtml(ep.title) +
        '">' +
        '<img class="player-facade__img" src="' +
        escapeHtml(ep.cover) +
        '" alt="' +
        escapeHtml("ИИгорь — " + ep.title) +
        '">' +
        '<span class="player-facade__play">' +
        '<span class="player-facade__circle" aria-hidden="true">▶</span>' +
        '<span class="player-facade__label">' +
        escapeHtml(getFacadeLabel(ep)) +
        "</span>" +
        "</span>" +
        "</button>";

      const facadeBtn = document.getElementById("facade-play-btn");
      if (facadeBtn) {
        facadeBtn.addEventListener("click", function () {
          saveLastEpisode(ep.id);
          renderTheater(true);
          renderReadyGrid();
        });
      }
    }

    document.getElementById("player-ep-number").textContent = getEpisodeBadge(ep, true);
    document.getElementById("player-ep-duration").textContent = ep.duration;
    document.getElementById("player-ep-quote").textContent = ep.quote;
    document.getElementById("player-ep-title").textContent = ep.title;
    document.getElementById("player-ep-desc").textContent = ep.fullDesc;

    const tagsEl = document.getElementById("player-ep-tags");
    tagsEl.innerHTML = (ep.tags || [])
      .map(function (t) {
        return '<span class="tag">' + escapeHtml(t) + "</span>";
      })
      .join("");

    const idx = readyEpisodes.findIndex(function (e) { return e.id === ep.id; });
    const prevBtn = document.getElementById("btn-prev-ep");
    const nextBtn = document.getElementById("btn-next-ep");
    prevBtn.disabled = idx <= 0;
    nextBtn.disabled = idx < 0 || idx >= readyEpisodes.length - 1;

    const watchedBtn = document.getElementById("btn-toggle-watched");
    const watchedText = document.getElementById("btn-watched-text");
    const isWatched = watchedSet.has(ep.id);
    watchedBtn.classList.toggle("is-active", isWatched);
    watchedText.textContent = isWatched ? "✓ Просмотрено" : "Отметить просмотренной";

    const vkBtn = document.getElementById("btn-open-vk");
    vkBtn.href = parsed.watchUrl || "#";
  }

  function selectEpisode(epId, autoplay, scrollToPlayer) {
    const ep = getEpisodeById(epId);
    if (!ep || ep.status !== "ready") return;
    currentEpId = ep.id;
    saveLastEpisode(ep.id);
    if (window.history && window.history.replaceState) {
      window.history.replaceState(null, "", "#ep=" + ep.id);
    }
    renderTheater(autoplay);
    renderReadyGrid();
    updateHeroCta();

    if (scrollToPlayer) {
      const theater = document.getElementById("theater");
      if (theater) {
        theater.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }
  }

  // ==================== GRIDS ====================

  function renderReadyGrid() {
    const grid = document.getElementById("ready-episodes-grid");
    grid.innerHTML = mainGridEpisodes
      .map(function (ep) {
        const isPlayable = ep.status === "ready" && Boolean(ep.vkUrl);

        if (!isPlayable) {
          return (
            '<button type="button" class="ep-card ep-card--wip" data-upcoming-id="' +
            escapeHtml(ep.id) +
            '">' +
            '<div class="ep-card__media">' +
            '<img class="ep-card__img" src="' +
            escapeHtml(ep.cover) +
            '" alt="' +
            escapeHtml("ИИгорь — " + ep.title + " (В производстве)") +
            '" loading="lazy">' +
            '<span class="ep-card__corner-left ep-card__corner-left--wip">🛠 В ПРОИЗВОДСТВЕ</span>' +
            '<span class="ep-card__corner-right">СКОРО</span>' +
            "</div>" +
            '<div class="ep-card__body">' +
            '<div class="ep-card__top-row">' +
            '<span class="ep-card__num">' +
            escapeHtml(getEpisodeBadge(ep, false)) +
            "</span>" +
            '<span class="ep-card__quote">' +
            escapeHtml(ep.statusLabel || "В производстве") +
            "</span>" +
            "</div>" +
            '<h3 class="ep-card__title">' +
            escapeHtml(ep.title) +
            "</h3>" +
            '<p class="ep-card__desc">' +
            escapeHtml(ep.shortDesc) +
            "</p>" +
            "</div>" +
            "</button>"
          );
        }

        const isActive = ep.id === currentEpId;
        const isWatched = watchedSet.has(ep.id);

        let leftBadge = "";
        if (isActive && isPlayerActive) {
          leftBadge = '<span class="ep-card__corner-left ep-card__corner-left--playing">▶ Сейчас играет</span>';
        } else if (isWatched) {
          leftBadge = '<span class="ep-card__corner-left ep-card__corner-left--watched">✓ Просмотрено</span>';
        }

        return (
          '<button type="button" class="ep-card' +
          (isActive ? " ep-card--active" : "") +
          '" data-ep-id="' +
          escapeHtml(ep.id) +
          '">' +
          '<div class="ep-card__media">' +
          '<img class="ep-card__img" src="' +
          escapeHtml(ep.cover) +
          '" alt="' +
          escapeHtml("ИИгорь — " + ep.title) +
          '" loading="lazy">' +
          '<span class="ep-card__play-hover" aria-hidden="true"><span class="ep-card__play-icon">▶</span></span>' +
          leftBadge +
          '<span class="ep-card__corner-right">' +
          escapeHtml(ep.duration) +
          "</span>" +
          "</div>" +
          '<div class="ep-card__body">' +
          '<div class="ep-card__top-row">' +
          '<span class="ep-card__num">' +
          escapeHtml(getEpisodeBadge(ep, false)) +
          "</span>" +
          '<span class="ep-card__quote">' +
          escapeHtml(ep.quote) +
          "</span>" +
          "</div>" +
          '<h3 class="ep-card__title">' +
          escapeHtml(ep.title) +
          "</h3>" +
          '<p class="ep-card__desc">' +
          escapeHtml(ep.shortDesc) +
          "</p>" +
          "</div>" +
          "</button>"
        );
      })
      .join("");

    grid.querySelectorAll("[data-ep-id]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        selectEpisode(btn.getAttribute("data-ep-id"), true, true);
      });
    });

    grid.querySelectorAll("[data-upcoming-id]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const ep = getEpisodeById(btn.getAttribute("data-upcoming-id"));
        if (ep) openPreviewModal(ep);
      });
    });
  }

  function renderUpcomingGrid() {
    const grid = document.getElementById("upcoming-episodes-grid");
    grid.innerHTML = upcomingEpisodes
      .map(function (ep) {
        return (
          '<button type="button" class="ep-card ep-card--upcoming" data-upcoming-id="' +
          escapeHtml(ep.id) +
          '">' +
          '<div class="ep-card__media">' +
          '<img class="ep-card__img" src="' +
          escapeHtml(ep.cover) +
          '" alt="' +
          escapeHtml("ИИгорь — " + ep.title) +
          '" loading="lazy">' +
          '<span class="ep-card__corner-left ep-card__corner-left--soon">СКОРО</span>' +
          '<span class="ep-card__corner-right">' +
          escapeHtml(ep.duration) +
          "</span>" +
          "</div>" +
          '<div class="ep-card__body">' +
          '<div class="ep-card__top-row">' +
          '<span class="ep-card__num">' +
          escapeHtml(ep.statusLabel) +
          "</span>" +
          '<span class="ep-card__quote">' +
          escapeHtml(ep.quote) +
          "</span>" +
          "</div>" +
          '<h3 class="ep-card__title">' +
          escapeHtml(ep.title) +
          "</h3>" +
          '<p class="ep-card__desc">' +
          escapeHtml(ep.shortDesc) +
          "</p>" +
          "</div>" +
          "</button>"
        );
      })
      .join("");

    grid.querySelectorAll("[data-upcoming-id]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const ep = getEpisodeById(btn.getAttribute("data-upcoming-id"));
        if (ep) openPreviewModal(ep);
      });
    });
  }

  function renderDossierAndIdeas() {
    const d = data.dossier;
    document.getElementById("dossier-portrait").src = d.portrait;
    document.getElementById("dossier-name").textContent = d.name;
    document.getElementById("dossier-note").textContent = d.note;

    document.getElementById("dossier-facts").innerHTML = d.facts
      .map(function (f) {
        return (
          '<div class="dossier-fact">' +
          "<dt>" +
          escapeHtml(f.label) +
          "</dt>" +
          "<dd>" +
          escapeHtml(f.value) +
          "</dd>" +
          "</div>"
        );
      })
      .join("");

    document.getElementById("credits-strip").innerHTML = data.series.credits
      .map(function (c) {
        return (
          '<div class="credit-chip">' +
          '<span class="credit-chip__role">' +
          escapeHtml(c.role) +
          ":</span>" +
          '<span class="credit-chip__name">' +
          escapeHtml(c.name) +
          "</span>" +
          "</div>"
        );
      })
      .join("");

    document.getElementById("ideas-grid").innerHTML = data.ideas
      .map(function (idea) {
        return (
          '<article class="idea-card">' +
          '<h3 class="idea-card__title">ИИгорь — ' +
          escapeHtml(idea.title) +
          "</h3>" +
          '<p class="idea-card__hint">' +
          escapeHtml(idea.hint) +
          "</p>" +
          "</article>"
        );
      })
      .join("");
  }

  // ==================== MODAL ====================

  function openPreviewModal(ep) {
    const modal = document.getElementById("preview-modal");
    document.getElementById("modal-cover").src = ep.cover;
    document.getElementById("modal-cover").alt = "ИИгорь — " + ep.title;
    document.getElementById("modal-status").textContent = ep.statusLabel;
    document.getElementById("modal-duration").textContent = ep.duration;
    document.getElementById("modal-quote").textContent = ep.quote;
    document.getElementById("modal-title").textContent = ep.title;
    document.getElementById("modal-desc").textContent = ep.fullDesc;
    document.getElementById("modal-tags").innerHTML = (ep.tags || [])
      .map(function (t) {
        return '<span class="tag">' + escapeHtml(t) + "</span>";
      })
      .join("");

    modal.hidden = false;
    document.body.classList.add("modal-open");
  }

  function closePreviewModal() {
    const modal = document.getElementById("preview-modal");
    if (!modal || modal.hidden) return;
    modal.hidden = true;
    document.body.classList.remove("modal-open");
  }

  // ==================== EVENTS ====================

  function bindEvents() {
    document.getElementById("hero-play-btn").addEventListener("click", function () {
      let targetId = currentEpId;
      if (watchedSet.size > 0 && watchedSet.size < readyEpisodes.length) {
        const nextUnwatched = readyEpisodes.find(function (e) { return !watchedSet.has(e.id); });
        if (nextUnwatched) targetId = nextUnwatched.id;
      }
      selectEpisode(targetId || readyEpisodes[0].id, true, true);
    });

    document.getElementById("btn-prev-ep").addEventListener("click", function () {
      const idx = readyEpisodes.findIndex(function (e) { return e.id === currentEpId; });
      if (idx > 0) selectEpisode(readyEpisodes[idx - 1].id, true, false);
    });

    document.getElementById("btn-next-ep").addEventListener("click", function () {
      const idx = readyEpisodes.findIndex(function (e) { return e.id === currentEpId; });
      if (idx >= 0 && idx < readyEpisodes.length - 1) {
        selectEpisode(readyEpisodes[idx + 1].id, true, false);
      }
    });

    document.getElementById("btn-toggle-watched").addEventListener("click", function () {
      if (!currentEpId) return;
      if (watchedSet.has(currentEpId)) {
        watchedSet.delete(currentEpId);
        showToast("Отметка снята");
      } else {
        watchedSet.add(currentEpId);
        showToast("Серия отмечена как просмотренная");
      }
      saveWatched();
      updateWatchProgress();
      renderTheater(isPlayerActive);
      renderReadyGrid();
    });

    document.getElementById("btn-copy-link").addEventListener("click", function () {
      const base = window.location.href.split("#")[0];
      const shareUrl = base + "#ep=" + currentEpId;

      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard
          .writeText(shareUrl)
          .then(function () {
            showToast("Ссылка на серию скопирована!");
          })
          .catch(function () {
            fallbackCopy(shareUrl);
          });
      } else {
        fallbackCopy(shareUrl);
      }
    });

    document.querySelectorAll("[data-modal-close]").forEach(function (el) {
      el.addEventListener("click", closePreviewModal);
    });

    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") {
        closePreviewModal();
      }
    });

    window.addEventListener("hashchange", function () {
      const fromHash = parseHashEpisode();
      if (fromHash && fromHash !== currentEpId) {
        selectEpisode(fromHash, false, true);
      }
    });
  }

  function fallbackCopy(text) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      showToast("Ссылка на серию скопирована!");
    } catch (_) {
      showToast("Скопируйте адрес из строки браузера");
    }
    document.body.removeChild(ta);
  }

  // ==================== INIT ====================

  renderHero();
  renderTheater(false);
  renderReadyGrid();
  renderUpcomingGrid();
  renderDossierAndIdeas();
  updateWatchProgress();
  bindEvents();

  // If opened with a direct #ep=... link, scroll cleanly to the player
  if (parseHashEpisode()) {
    const theater = document.getElementById("theater");
    if (theater) {
      setTimeout(function () {
        theater.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 150);
    }
  }
})();
