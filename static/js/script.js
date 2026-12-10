document.addEventListener("DOMContentLoaded", () => {
  const submit = document.querySelector('input[type="submit"]');
  const urlInput = document.querySelector('input[name="URL"]');
  const log = document.getElementById("log");
  const hamburgerBtn = document.querySelector("body > header > button");
  const closeBtn = document.getElementById("closeBtn");
  const offcanvas = document.getElementById("offcanvas");
  const overlay = document.getElementById("overlay");
  const prefModal = document.getElementById("pref-modal");
  const prefOverlay = document.getElementById("pref-overlay");

  /* ─────────────────────────────────────────────
     Offcanvas (downloads list) open/close
  ───────────────────────────────────────────── */
  function openOffcanvas() {
    offcanvas.classList.add("active");
    overlay.classList.add("active");
    hamburgerBtn.classList.add("active");
    hamburgerBtn.setAttribute("aria-expanded", "true");
    if (window.webdlpLibrary) window.webdlpLibrary.refresh();
  }

  function closeOffcanvas() {
    offcanvas.classList.remove("active");
    overlay.classList.remove("active");
    hamburgerBtn.classList.remove("active");
    hamburgerBtn.setAttribute("aria-expanded", "false");
  }

  hamburgerBtn.addEventListener("click", () => {
    if (offcanvas.classList.contains("active")) closeOffcanvas();
    else openOffcanvas();
  });
  closeBtn.addEventListener("click", closeOffcanvas);
  overlay.addEventListener("click", closeOffcanvas);

  /* ─────────────────────────────────────────────
     Preferences dialog
  ───────────────────────────────────────────── */
  const prefTabs = prefModal.querySelectorAll(".pref-tab");
  const prefPanels = prefModal.querySelectorAll(".pref-panel");
  let prefReturnFocus = null;

  function selectPrefTab(name) {
    prefTabs.forEach((tab) => {
      const selected = tab.dataset.tab === name;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
    });
    prefPanels.forEach((panel) => {
      panel.hidden = panel.dataset.panel !== name;
    });
    const panels = prefModal.querySelector(".pref-panels");
    if (panels) panels.scrollTop = 0;
  }

  function openPreferences(tab) {
    prefReturnFocus = document.activeElement;
    selectPrefTab(tab || "general");
    prefModal.hidden = false;
    prefModal.style.display = "flex";
    prefOverlay.style.display = "block";
    prefOverlay.removeAttribute("aria-hidden");
    const active = prefModal.querySelector('.pref-tab[aria-selected="true"]');
    if (active) active.focus();
  }

  function closePreferences() {
    prefModal.hidden = true;
    prefModal.style.display = "none";
    prefOverlay.style.display = "none";
    prefOverlay.setAttribute("aria-hidden", "true");
    if (prefReturnFocus && prefReturnFocus.focus) prefReturnFocus.focus();
  }

  prefTabs.forEach((tab) => {
    tab.addEventListener("click", () => selectPrefTab(tab.dataset.tab));
    tab.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const list = Array.from(prefTabs);
      const i = list.indexOf(tab);
      const next = list[(i + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length];
      selectPrefTab(next.dataset.tab);
      next.focus();
    });
  });

  document.getElementById("open-preferences").addEventListener("click", () => openPreferences());
  document.getElementById("pref-close").addEventListener("click", closePreferences);
  document.getElementById("pref-done").addEventListener("click", closePreferences);
  prefOverlay.addEventListener("click", closePreferences);

  document.querySelectorAll("[data-pref-tab]").forEach((el) => {
    el.addEventListener("click", () => openPreferences(el.dataset.prefTab));
  });

  document.querySelectorAll("[data-open-cookies]").forEach((el) => {
    el.addEventListener("click", () => {
      if (window.webdlpCookies) window.webdlpCookies.open();
    });
  });

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    // The cookie dialog can sit on top of Preferences; it handles its own
    // Escape, and only the topmost dialog should close.
    const cookieModal = document.getElementById("ck-setup-modal");
    if (cookieModal && !cookieModal.hasAttribute("hidden")) return;
    if (document.querySelector(".lib-menu")) return; // library menu closes itself
    if (!prefModal.hidden) closePreferences();
    else if (offcanvas.classList.contains("active")) closeOffcanvas();
  });

  /* ─────────────────────────────────────────────
     Mode toggle: Video vs Audio only
  ───────────────────────────────────────────── */
  const modeVideoBtn = document.getElementById("mode-video");
  const modeAudioBtn = document.getElementById("mode-audio");
  const videoFormatSection = document.getElementById("video-format-section");
  const audioFormatSection = document.getElementById("audio-format-section");
  let currentMode = "video";

  function setMode(mode) {
    currentMode = mode === "audio" ? "audio" : "video";
    const isVideo = currentMode === "video";

    modeVideoBtn.classList.toggle("active", isVideo);
    modeVideoBtn.setAttribute("aria-pressed", String(isVideo));
    modeAudioBtn.classList.toggle("active", !isVideo);
    modeAudioBtn.setAttribute("aria-pressed", String(!isVideo));

    videoFormatSection.hidden = !isVideo;
    audioFormatSection.hidden = isVideo;

    updateModeChip();
  }

  modeVideoBtn.addEventListener("click", () => {
    setMode("video");
    savePrefs();
  });
  modeAudioBtn.addEventListener("click", () => {
    setMode("audio");
    savePrefs();
  });

  /* ─────────────────────────────────────────────
     Paired switch + value input rows
     (Limit rate, Retries, Concurrent fragments)
  ───────────────────────────────────────────── */
  const PAIRED = [
    ["limit-rate-toggle", "limit-rate-value"],
    ["retries-toggle", "retries-value"],
    ["concurrent-fragments-toggle", "concurrent-fragments-value"],
  ];

  function syncPaired() {
    PAIRED.forEach(([toggleId, valueId]) => {
      const toggle = document.getElementById(toggleId);
      const value = document.getElementById(valueId);
      if (toggle && value) value.disabled = !toggle.checked;
    });
  }

  /* ─────────────────────────────────────────────
     Chip row - reflect active settings
  ───────────────────────────────────────────── */
  const formatSelect = document.getElementById("format-select");
  const audioFormatSelect = document.getElementById("audio-format-select");

  function updateModeChip() {
    const chip = document.querySelector('[data-chip="mode"]');
    if (!chip) return;
    const textEl = chip.querySelector("[data-chip-text]");
    const icon = chip.querySelector("i");

    if (currentMode === "video") {
      const label = formatSelect.options[formatSelect.selectedIndex].text;
      if (textEl) textEl.textContent = `Video, ${label.toLowerCase()}`;
      if (icon) {
        icon.classList.remove("ti-music");
        icon.classList.add("ti-video");
      }
    } else {
      const label = audioFormatSelect.options[audioFormatSelect.selectedIndex].text;
      if (textEl) textEl.textContent = `Audio only, ${label}`;
      if (icon) {
        icon.classList.remove("ti-video");
        icon.classList.add("ti-music");
      }
    }
  }

  function syncChips() {
    updateModeChip();
    document.querySelectorAll("input[data-chip-on]").forEach((input) => {
      const chip = document.querySelector(`.chip[data-chip="${input.dataset.chip}"]`);
      const textEl = chip && chip.querySelector("[data-chip-text]");
      if (textEl) textEl.textContent = input.checked ? input.dataset.chipOn : input.dataset.chipOff;
    });
  }

  /* ─────────────────────────────────────────────
     Persist preferences in this browser
  ───────────────────────────────────────────── */
  const PREF_KEY = "webdlp.preferences.v1";
  const prefFields = prefModal.querySelectorAll("input, select");

  function fieldKey(el) {
    return el.type === "radio" ? `radio:${el.name}` : el.id || el.name;
  }

  function radioValue(el) {
    return `${el.dataset.arg || ""}|${el.dataset.value || ""}`;
  }

  function snapshotPrefs() {
    const state = { mode: currentMode };
    prefFields.forEach((el) => {
      if (el.type === "radio") {
        if (el.checked) state[fieldKey(el)] = radioValue(el);
      } else if (el.type === "checkbox") {
        state[fieldKey(el)] = el.checked;
      } else {
        state[fieldKey(el)] = el.value;
      }
    });
    return state;
  }

  function applyPrefs(state) {
    if (!state || typeof state !== "object") return;
    prefFields.forEach((el) => {
      const key = fieldKey(el);
      if (!(key in state)) return;
      if (el.type === "radio") el.checked = state[key] === radioValue(el);
      else if (el.type === "checkbox") el.checked = !!state[key];
      else if (typeof state[key] === "string") {
        // Only accept a stored select value that is still one of its options.
        if (el.tagName !== "SELECT" || Array.from(el.options).some((o) => o.value === state[key])) {
          el.value = state[key];
        }
      }
    });
    setMode(state.mode);
    syncPaired();
    syncChips();
  }

  function savePrefs() {
    try {
      localStorage.setItem(PREF_KEY, JSON.stringify(snapshotPrefs()));
    } catch {
      // storage unavailable (private window, blocked) - preferences just won't persist
    }
  }

  const DEFAULT_PREFS = snapshotPrefs();

  try {
    const stored = localStorage.getItem(PREF_KEY);
    if (stored) applyPrefs(JSON.parse(stored));
  } catch {
    // corrupt or unavailable - keep the defaults
  }

  prefFields.forEach((el) => {
    el.addEventListener("change", () => {
      syncPaired();
      syncChips();
      savePrefs();
    });
  });

  document.getElementById("pref-reset").addEventListener("click", () => {
    applyPrefs(DEFAULT_PREFS);
    savePrefs();
  });

  /* ─────────────────────────────────────────────
     Activity panel: thumbnail, step list, and a
     progress bar along the top edge of the panel
  ───────────────────────────────────────────── */
  const progressTrack = log.querySelector(".log-progress-track");
  const progressFill = log.querySelector(".log-progress-fill");
  progressTrack.removeAttribute("aria-hidden");
  progressTrack.setAttribute("role", "progressbar");
  progressTrack.setAttribute("aria-label", "Download progress");
  progressTrack.setAttribute("aria-valuemin", "0");
  progressTrack.setAttribute("aria-valuemax", "100");

  let stepsEl = null;
  let thumbEl = null;
  let lastPercent = 0;
  // The link the panel is showing, and whether that download is still running.
  let activeUrl = null;
  let activeRunning = false;

  /** Back to the "No activity yet" state the page loads with. */
  function resetLog() {
    Array.from(log.children).forEach((child) => {
      if (child !== progressTrack) child.remove();
    });
    log.classList.remove("log--error", "log--stacked");
    setProgress("idle");
    stepsEl = null;
    thumbEl = null;
    currentThumbId = null; // a thumbnail still loading is ignored when it arrives
    activeUrl = null;

    const empty = document.createElement("div");
    empty.className = "log-empty";
    const i = document.createElement("i");
    i.className = "ti ti-photo-video";
    i.setAttribute("aria-hidden", "true");
    const text = document.createElement("span");
    text.textContent = "No activity yet";
    empty.append(i, text);
    log.appendChild(empty);
  }

  // A file deleted from the Downloads panel. If it came from the download this
  // panel is showing, its Save button would now fetch nothing - and the browser
  // saves the server's "File not found" reply as file.txt - so clear the panel.
  window.addEventListener("webdlp:file-deleted", (e) => {
    if (!activeRunning && activeUrl && e.detail && e.detail.url === activeUrl) resetLog();
  });

  /** state: "idle" | "indeterminate" | "progress" | "done" | "error" */
  function setProgress(state, percent) {
    log.classList.toggle("is-indeterminate", state === "indeterminate");
    log.classList.toggle("is-progress", state === "progress");
    log.classList.toggle("is-done", state === "done");
    log.classList.toggle("is-error", state === "error");

    let width = 0;
    if (state === "progress") width = Math.min(100, Math.max(0, percent));
    else if (state === "done" || state === "error") width = 100;

    // A playlist or a separate audio stream starts a new file at 0%. Snap
    // back rather than animate the bar sliding backwards.
    progressFill.classList.toggle("no-transition", width < lastPercent);
    progressFill.style.width = state === "indeterminate" ? "" : `${width}%`;
    lastPercent = width;

    if (state === "progress") progressTrack.setAttribute("aria-valuenow", String(Math.round(width)));
    else progressTrack.removeAttribute("aria-valuenow");
  }

  function clearLog(sourceUrl) {
    Array.from(log.children).forEach((child) => {
      if (child !== progressTrack) child.remove();
    });
    log.classList.remove("log--error");
    setProgress("idle");

    const body = document.createElement("div");
    body.className = "log-body";

    thumbEl = document.createElement("figure");
    thumbEl.className = "log-thumb";
    body.appendChild(thumbEl);

    stepsEl = document.createElement("div");
    stepsEl.className = "log-steps";
    body.appendChild(stepsEl);

    log.appendChild(body);
    activeUrl = sourceUrl;
    thumbRatio = 16 / 9;
    showThumbnail(sourceUrl);
    updateLogLayout();
  }

  /* ── Thumbnail ─────────────────────────────── */
  let currentThumbId = null;
  let thumbRatio = 16 / 9;

  /**
   * Side by side, the thumbnail fills the panel's height and its width follows
   * from its aspect ratio. When that would leave the steps less than their
   * minimum column, stack instead of cropping the image. Uses the side-by-side
   * height (60dvh minus padding, as in style.css) rather than the current one,
   * so switching layout cannot flip the decision back.
   */
  function updateLogLayout() {
    if (!thumbEl) {
      log.classList.remove("log--stacked");
      return;
    }
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const padding = 1.25 * rem * 2;
    const sideHeight = window.innerHeight * 0.6 - padding;
    const neededWidth = padding + sideHeight * thumbRatio + 1.5 * rem + 16 * rem; // + gap + steps
    log.classList.toggle("log--stacked", log.clientWidth < neededWidth);
  }

  window.addEventListener("resize", updateLogLayout);

  function youtubeIdFromUrl(raw) {
    let u;
    try {
      u = new URL(raw);
    } catch {
      return null;
    }
    const host = u.hostname.replace(/^(www|m|music)\./, "");
    let id = null;
    if (host === "youtu.be") {
      id = u.pathname.split("/")[1];
    } else if (host === "youtube.com" || host === "youtube-nocookie.com") {
      id = u.searchParams.get("v");
      if (!id) {
        const m = u.pathname.match(/^\/(?:shorts|embed|live|v)\/([^/?#]+)/);
        if (m) id = m[1];
      }
    }
    return id && /^[\w-]{11}$/.test(id) ? id : null;
  }

  function isPlaylistUrl(raw) {
    try {
      return new URL(raw).searchParams.has("list");
    } catch {
      return false;
    }
  }

  function renderThumbPlaceholder(icon, text) {
    if (!thumbEl) return;
    currentThumbId = null;
    thumbEl.classList.add("log-thumb--placeholder");
    thumbEl.innerHTML = "";
    const i = document.createElement("i");
    i.className = `ti ${icon}`;
    i.setAttribute("aria-hidden", "true");
    const caption = document.createElement("figcaption");
    caption.textContent = text;
    thumbEl.append(i, caption);
  }

  function setThumbnailId(videoId) {
    if (!thumbEl || !videoId || videoId === currentThumbId) return;
    currentThumbId = videoId;

    const img = new Image();
    img.alt = "Video thumbnail";
    img.decoding = "async";
    // maxresdefault is not generated for every video; YouTube then serves a
    // 120px-wide grey placeholder instead of an error, so check the size too.
    const candidates = [
      `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
      `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    ];
    let attempt = 0;
    const tryNext = () => {
      if (attempt >= candidates.length) {
        if (currentThumbId === videoId) renderThumbPlaceholder("ti-video", "No preview available");
        return;
      }
      img.src = candidates[attempt++];
    };
    img.onload = () => {
      if (currentThumbId !== videoId) return;
      if (img.naturalWidth <= 120 && attempt < candidates.length) return tryNext();
      // The panel sizes the thumbnail's width from its proportions. hqdefault
      // is 4:3 with the black letterbox bars baked in, so it keeps 16:9 and
      // the bars are cropped away instead.
      const isLetterboxed = img.src.includes("/hqdefault.");
      thumbRatio = isLetterboxed ? 16 / 9 : img.naturalWidth / img.naturalHeight;
      thumbEl.style.setProperty(
        "--thumb-ratio",
        isLetterboxed ? "16 / 9" : `${img.naturalWidth} / ${img.naturalHeight}`,
      );
      updateLogLayout();
      thumbEl.classList.remove("log-thumb--placeholder");
      const badge = thumbEl.querySelector(".log-thumb-badge");
      thumbEl.innerHTML = "";
      thumbEl.appendChild(img);
      if (badge) thumbEl.appendChild(badge);
    };
    img.onerror = tryNext;
    tryNext();
  }

  function showThumbnail(sourceUrl) {
    const id = youtubeIdFromUrl(sourceUrl);
    if (id) {
      renderThumbPlaceholder("ti-loader-2 log-thumb-spin", "Loading preview");
      setThumbnailId(id);
    } else if (isPlaylistUrl(sourceUrl)) {
      renderThumbPlaceholder("ti-playlist", "Playlist");
    } else {
      let host = "";
      try {
        host = new URL(sourceUrl).hostname.replace(/^www\./, "");
      } catch {
        // not a URL - the server will refuse it
      }
      renderThumbPlaceholder("ti-video", host || "Preview unavailable");
    }
  }

  function setPlaylistBadge(index, total) {
    if (!thumbEl) return;
    let badge = thumbEl.querySelector(".log-thumb-badge");
    if (!badge) {
      badge = document.createElement("span");
      badge.className = "log-thumb-badge";
      thumbEl.appendChild(badge);
    }
    badge.textContent = `${index} / ${total}`;
  }

  /* ── Steps ─────────────────────────────────── */
  const STEP_ICONS = {
    pending: "ti-circle-dashed",
    done: "ti-circle-check-filled",
    error: "ti-circle-x-filled",
  };

  function renderStep(step, state, label) {
    step.className = `log-step log-step--${state}`;
    const detail = step.querySelector(".log-step-detail");
    step.innerHTML = "";
    let marker;
    if (state === "active") {
      marker = document.createElement("span");
      marker.className = "log-spinner";
    } else {
      marker = document.createElement("i");
      marker.className = `ti ${STEP_ICONS[state]}`;
    }
    marker.setAttribute("aria-hidden", "true");
    const text = document.createElement("span");
    text.className = "log-step-label";
    text.textContent = label;
    step.append(marker, text);
    if (detail && state === "active") step.appendChild(detail);
  }

  function getStep(key) {
    return stepsEl ? stepsEl.querySelector(`[data-step-key="${key}"]`) : null;
  }

  function addStep(key, label, state) {
    const step = document.createElement("div");
    step.dataset.stepKey = key;
    renderStep(step, state, label);
    stepsEl.appendChild(step);
    return step;
  }

  function setStepState(key, state, label) {
    const step = getStep(key);
    if (!step) return;
    renderStep(step, state, label || step.querySelector(".log-step-label").textContent);
  }

  function setStepDetail(key, text) {
    const step = getStep(key);
    if (!step) return;
    let detail = step.querySelector(".log-step-detail");
    if (!detail) {
      detail = document.createElement("span");
      detail.className = "log-step-detail";
      step.appendChild(detail);
    }
    detail.textContent = text;
  }

  /* ─────────────────────────────────────────────
     Save button - a single button either way: the
     one video file, or (when a playlist produced
     several) all of them bundled into one .zip
  ───────────────────────────────────────────── */
  function renderSaveActions(id, summary) {
    const actions = document.createElement("div");
    actions.className = "log-save-actions";
    stepsEl.appendChild(actions);

    function addSaveButton(label, href) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "log-save-btn";
      const icon = document.createElement("i");
      icon.className = "ti ti-download";
      icon.setAttribute("aria-hidden", "true");
      btn.appendChild(icon);
      btn.appendChild(document.createTextNode(label));
      btn.addEventListener("click", () => saveIfStillThere(href));
      actions.appendChild(btn);
    }

    if (summary && summary.succeeded > 1) {
      addSaveButton(`Download all ${summary.succeeded} as ZIP`, `/zip?id=${id}`);
    } else {
      addSaveButton("Save file", `/file?id=${id}`);
    }
  }

  /**
   * The file may have been deleted since the download finished (from the
   * Downloads panel, or outside the app). Downloading it then would save the
   * server's "File not found" reply as file.txt, so ask for its first byte
   * (the server honours Range) and only start the real download if it exists.
   */
  async function saveIfStillThere(href) {
    try {
      const probe = await fetch(href, { headers: { Range: "bytes=0-0" } });
      if (probe.body) probe.body.cancel();
      if (!probe.ok) {
        if (window.webdlpLibrary) {
          window.webdlpLibrary.toast("This file is no longer on disk.", "error");
          window.webdlpLibrary.refresh();
        }
        resetLog();
        return;
      }
    } catch {
      // Could not check (server unreachable); let the browser try and report it.
    }
    triggerDownload(href);
  }

  function triggerDownload(href) {
    const a = document.createElement("a");
    a.href = href;
    a.download = "";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  /* ─────────────────────────────────────────────
     "N items skipped" panel - shown after a
     playlist finishes with some items unavailable
  ───────────────────────────────────────────── */
  function renderProblemItems(failedItems, succeededCount) {
    const panel = document.createElement("div");
    panel.className = "log-problem-panel";

    const heading = document.createElement("div");
    heading.className = "log-problem-heading";
    const icon = document.createElement("i");
    icon.className = "ti ti-alert-triangle";
    icon.setAttribute("aria-hidden", "true");
    heading.appendChild(icon);
    const countText =
      `${failedItems.length} item${failedItems.length === 1 ? "" : "s"} skipped` +
      (succeededCount > 0 ? ` (${succeededCount} downloaded successfully)` : "");
    heading.appendChild(document.createTextNode(` ${countText}`));
    panel.appendChild(heading);

    const list = document.createElement("ul");
    list.className = "log-problem-list";
    failedItems.forEach((item) => {
      const li = document.createElement("li");

      const label = document.createElement("span");
      label.className = "log-problem-label";
      label.textContent = item.videoId
        ? `${item.extractor ? `[${item.extractor}] ` : ""}${item.videoId}`
        : item.extractor
          ? `[${item.extractor}]`
          : "Item";

      const message = document.createElement("span");
      message.className = "log-problem-message";
      message.textContent = item.message;

      li.appendChild(label);
      li.appendChild(message);
      list.appendChild(li);
    });
    panel.appendChild(list);

    stepsEl.appendChild(panel);
  }

  function showError(message) {
    log.classList.add("log--error");
    setProgress("error");

    const msg = document.createElement("div");
    msg.className = "log-error-msg";
    msg.textContent = message;
    stepsEl.appendChild(msg);

    const actions = document.createElement("div");
    actions.className = "log-error-actions";
    actions.innerHTML = `
      <button type="button" class="log-error-retry">
        <i class="ti ti-refresh" aria-hidden="true"></i> Retry
      </button>
      <button type="button" class="log-error-cookies">
        <i class="ti ti-cookie" aria-hidden="true"></i> Set up cookies
      </button>
    `;
    stepsEl.appendChild(actions);

    actions.querySelector(".log-error-retry").addEventListener("click", () => submit.click());
    actions.querySelector(".log-error-cookies").addEventListener("click", () => {
      closeOffcanvas();
      if (window.webdlpCookies) window.webdlpCookies.open();
    });
  }

  /* ─────────────────────────────────────────────
     Collect yt-dlp option args from Preferences
  ───────────────────────────────────────────── */
  function pushOption(options, el) {
    const arg = el.getAttribute("data-arg");
    if (!arg) return;
    const value = el.getAttribute("data-value");
    options.push(value ? { arg, value } : { arg });
  }

  function collectOptions() {
    const options = [];

    if (currentMode === "video") {
      if (formatSelect.value) options.push({ arg: "--format", value: formatSelect.value });
      videoFormatSection
        .querySelectorAll('input[type="checkbox"]:checked')
        .forEach((cb) => pushOption(options, cb));
    } else {
      options.push({ arg: "--extract-audio" });
      if (audioFormatSelect.value) {
        options.push({ arg: "--audio-format", value: audioFormatSelect.value });
      }
    }

    prefModal
      .querySelectorAll('input[type="radio"]:checked')
      .forEach((radio) => pushOption(options, radio));

    // Plain switches. Paired switches carry a value from their text input and
    // are handled below - collecting them here too sent the flag twice, which
    // the server refuses.
    prefModal
      .querySelectorAll('input[type="checkbox"]:checked:not([data-paired])')
      .forEach((cb) => {
        if (!videoFormatSection.contains(cb)) pushOption(options, cb);
      });

    PAIRED.forEach(([toggleId, valueId]) => {
      const toggle = document.getElementById(toggleId);
      const value = document.getElementById(valueId);
      if (toggle && toggle.checked && value && value.value.trim()) {
        options.push({ arg: toggle.getAttribute("data-arg"), value: value.value.trim() });
      }
    });

    return options;
  }

  /* ─────────────────────────────────────────────
     Submit handler
  ───────────────────────────────────────────── */
  submit.addEventListener("click", async (event) => {
    event.preventDefault();
    const options = collectOptions();

    const url = urlInput.value.trim();
    if (!url) {
      urlInput.focus();
      return;
    }

    // Unique per click (not derived from the URL) - the backend keys its
    // in-memory progress queue and per-run file list off this id, so reusing
    // the same id for two submissions of the same URL would let their
    // progress/results interleave.
    const id = generateId();

    // Populated from the "summary:{...}" SSE message the backend sends right
    // before "done"/"error".
    let downloadSummary = null;
    let finished = false;

    clearLog(url);
    activeRunning = true;
    setProgress("indeterminate");
    addStep("fetch-info", "Fetching video info", "active");

    const eventSource = new EventSource(`/progress?id=${id}`);

    eventSource.onmessage = (event) => {
      const data = event.data;

      if (data.startsWith("summary:")) {
        try {
          downloadSummary = JSON.parse(data.slice("summary:".length));
        } catch {
          downloadSummary = null;
        }
        return;
      }

      if (data === "done") {
        finished = true;
        activeRunning = false;
        eventSource.close();
        setProgress("done");
        setStepState("fetch-info", "done");
        setStepState("download", "done");
        if (getStep("subs")) setStepState("subs", "done");
        if (getStep("post")) setStepState("post", "done");

        const failedCount = downloadSummary ? downloadSummary.failed.length : 0;
        const succeededCount = downloadSummary ? downloadSummary.succeeded : 1;
        addStep(
          "complete",
          failedCount > 0
            ? `Download complete - ${succeededCount} of ${succeededCount + failedCount} ready to save`
            : "Download complete - ready to save",
          "done",
        );

        renderSaveActions(id, downloadSummary);
        if (downloadSummary && downloadSummary.failed.length > 0) {
          renderProblemItems(downloadSummary.failed, downloadSummary.succeeded);
        }
        if (window.webdlpLibrary) window.webdlpLibrary.refresh();
      } else if (data === "error") {
        finished = true;
        activeRunning = false;
        eventSource.close();
        setProgress("error");
        setStepState("fetch-info", "done");
        if (getStep("post")) setStepState("post", "error", "Post-processing failed");
        if (getStep("download")) setStepState("download", "error", "Download failed");
        else addStep("download", "Download failed", "error");

        // A playlist where every item failed still has a useful per-item
        // breakdown - show that instead of the generic cookie-wall message.
        if (downloadSummary && downloadSummary.failed.length > 0) {
          renderProblemItems(downloadSummary.failed, downloadSummary.succeeded);
          return;
        }

        fetch(`/error?id=${id}`)
          .then((r) => r.text())
          .then((errText) => console.error("[yt-dlp error]", errText || "(no error output captured)"))
          .catch(() => console.error("[yt-dlp error] Could not retrieve error details."))
          .finally(() =>
            showError(
              "Sign-in required: this video may be age-restricted or region-locked. Try adding cookies from your browser.",
            )
          );
      } else {
        handleLogLine(data);
      }

      stepsEl.scrollTop = stepsEl.scrollHeight;
    };

    eventSource.onerror = (event) => {
      console.error("[yt-dlp SSE] Connection error", event);
      eventSource.close();
      activeRunning = false;
    };

    const params = new URLSearchParams({ url, id, options: JSON.stringify(options) });

    try {
      const res = await fetch(`/download?${params.toString()}`);
      if (!res.ok && !finished) {
        activeRunning = false;
        // The server refused the request outright (bad URL, bad option), so
        // no progress will ever arrive - say why instead of spinning forever.
        const reason = (await res.text()) || `Request failed (${res.status})`;
        eventSource.close();
        setStepState("fetch-info", "error", "Could not start download");
        showError(reason);
      } else if (res.ok) {
        // The server records downloads under a canonical form of the link (no
        // &t=, si= ...); match deletions from the Downloads panel against that.
        const body = await res.json().catch(() => null);
        if (body && body.key && activeUrl === url) activeUrl = body.key;
      }
    } catch {
      if (!finished) {
        activeRunning = false;
        eventSource.close();
        setStepState("fetch-info", "error", "Could not reach the server");
        showError("The webdlp server is not responding. Is it still running?");
      }
    }
  });

  /* ─────────────────────────────────────────────
     Parse a raw yt-dlp output line into step,
     thumbnail and progress-bar updates
  ───────────────────────────────────────────── */
  function handleLogLine(line) {
    // [youtube] dQw4w9WgXcQ: Downloading webpage - which video is being
    // processed, so a playlist's thumbnail follows along item by item.
    const itemMatch = line.match(/^\[youtube\]\s+([\w-]{11}):\s/);
    if (itemMatch) {
      setThumbnailId(itemMatch[1]);
      return;
    }

    // [download] Downloading item 3 of 40
    const positionMatch = line.match(/Downloading (?:item|video) (\d+) of (\d+)/i);
    if (positionMatch) {
      setPlaylistBadge(positionMatch[1], positionMatch[2]);
      return;
    }

    // [download]  64.0% of 22.3MiB at 3.1MiB/s ETA 00:03
    const progressMatch = line.match(
      /\[download\]\s+(\d+(?:\.\d+)?)%(?:\s+of\s+~?\s*([\d.]+\w+))?(?:\s+at\s+([\d.]+\w+\/s))?(?:\s+ETA\s+([\d:]+))?/,
    );

    if (progressMatch) {
      setStepState("fetch-info", "done");
      if (!getStep("download")) addStep("download", "Downloading", "active");

      setProgress("progress", parseFloat(progressMatch[1]));

      const metaParts = [];
      if (progressMatch[2]) metaParts.push(progressMatch[2]);
      if (progressMatch[3]) metaParts.push(progressMatch[3]);
      if (progressMatch[4]) metaParts.push(`ETA ${progressMatch[4]}`);
      setStepDetail("download", metaParts.join(" · "));
      return;
    }

    if (/Writing video subtitles/i.test(line)) {
      setStepState("fetch-info", "done");
      if (!getStep("subs")) addStep("subs", "Downloading subtitles", "active");
      return;
    }

    if (/\[ffmpeg\]|\[Merger\]|\[EmbedSubtitle\]|\[Metadata\]|Merging formats|Embedding/i.test(line)) {
      if (getStep("subs")) setStepState("subs", "done");
      if (getStep("download")) setStepState("download", "done");
      if (!getStep("post")) addStep("post", "Merging and embedding metadata", "active");
      setProgress("indeterminate");
      return;
    }

    if (!getStep("fetch-info")) addStep("fetch-info", "Fetching video info", "active");
  }

  /* ─────────────────────────────────────────────
     A fresh id for each download submission
  ───────────────────────────────────────────── */
  function generateId() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return Array.from(crypto.getRandomValues(new Uint8Array(16)))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }

  // Initial state
  syncPaired();
  syncChips();
  setMode(currentMode);
});
