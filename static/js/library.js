/**
 * library.js
 *
 * The Downloads panel: every file previously downloaded, each with a "⋮" menu
 * to download it again, export it to another format, or delete it from disk.
 *
 * Exposes window.webdlpLibrary.refresh() so the rest of the page can ask for
 * the list to be reloaded (when the panel opens, when a download finishes).
 */

(function () {
  "use strict";

  let listEl, emptyEl, countEl;
  let openMenu = null; // { el, button, item }
  const busy = new Map(); // file id -> label shown while exporting

  /* ─────────────────────────────────────────────
     Helpers
  ───────────────────────────────────────────── */
  function formatSize(bytes) {
    if (!Number.isFinite(bytes)) return "";
    const units = ["B", "KB", "MB", "GB", "TB"];
    let i = 0;
    let n = bytes;
    while (n >= 1024 && i < units.length - 1) {
      n /= 1024;
      i++;
    }
    return `${n >= 10 || i === 0 ? Math.round(n) : n.toFixed(1)} ${units[i]}`;
  }

  function formatDate(iso) {
    const d = new Date(iso);
    return Number.isNaN(d.getTime())
      ? ""
      : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  }

  /**
   * Splits a file name into the part that may be cut short and the part that
   * must stay: the last few characters of the name plus its extension, e.g.
   * "My mouse could only scroll one way, so I wrote a program to fix it!.mkv"
   * -> ["My mouse could only … to ", "fix it!.mkv"].
   */
  function splitForMiddleEllipsis(fileName, keepChars = 6, maxChars = 14) {
    const dot = fileName.lastIndexOf(".");
    // An extension is a short run after the last dot, not a dot in a title.
    const hasExt = dot > 0 && fileName.length - dot <= 6;
    const stemEnd = hasExt ? dot : fileName.length;
    let cut = Math.max(0, stemEnd - keepChars);
    // Start the tail at the beginning of a word ("fix it!", not "ix it!"),
    // unless that word is so long the tail would crowd out the head.
    const space = fileName.lastIndexOf(" ", cut);
    if (space >= 0 && stemEnd - (space + 1) <= maxChars) cut = space + 1;
    return [fileName.slice(0, cut), fileName.slice(cut)];
  }

  function icon(name) {
    const i = document.createElement("i");
    i.className = `ti ${name}`;
    i.setAttribute("aria-hidden", "true");
    return i;
  }

  function toast(message, kind) {
    const el = document.createElement("div");
    el.className = `ck-toast${kind === "error" ? " ck-toast--error" : ""}`;
    el.setAttribute("role", kind === "error" ? "alert" : "status");
    el.appendChild(icon(kind === "error" ? "ti-alert-circle" : "ti-circle-check"));
    el.appendChild(document.createTextNode(` ${message}`));
    document.body.appendChild(el);
    requestAnimationFrame(() => el.classList.add("ck-toast--visible"));
    setTimeout(() => {
      el.classList.remove("ck-toast--visible");
      setTimeout(() => el.remove(), 400);
    }, 4000);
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
     List
  ───────────────────────────────────────────── */
  let items = [];

  async function refresh() {
    try {
      const res = await fetch("/library");
      if (!res.ok) throw new Error();
      const data = await res.json();
      items = Array.isArray(data.items) ? data.items : [];
    } catch {
      items = [];
    }
    render();
  }

  function render() {
    closeMenu();
    listEl.innerHTML = "";
    items.forEach((item) => listEl.appendChild(renderItem(item)));

    emptyEl.hidden = items.length > 0;
    countEl.hidden = items.length === 0;
    countEl.textContent = String(items.length);
  }

  function renderItem(item) {
    const li = document.createElement("li");
    li.className = "lib-item";
    li.dataset.id = String(item.id);

    // Shortened in the middle, not at the end: copies exported from one video
    // share a long title and differ only in their extension, so the tail
    // (last few characters + extension) always stays visible and the head
    // takes the "…" when the row is too narrow.
    const name = document.createElement("span");
    name.className = "lib-name";
    const [headText, tailText] = splitForMiddleEllipsis(item.name);
    const head = document.createElement("span");
    head.className = "lib-name-head";
    head.textContent = headText;
    const tail = document.createElement("span");
    tail.className = "lib-name-tail";
    tail.textContent = tailText;
    name.append(head, tail);
    name.title = [item.name, [formatSize(item.size), formatDate(item.downloadedAt)].filter(Boolean).join(" · ")]
      .join("\n");
    li.appendChild(name);

    const status = busy.get(item.id);
    if (status) {
      li.classList.add("lib-item--busy");
      const note = document.createElement("span");
      note.className = "lib-status";
      note.textContent = status.label;
      li.appendChild(note);

      // A bar along the bottom of the row, filled as ffmpeg reports progress;
      // a sliding segment while there is nothing to measure yet.
      const track = document.createElement("span");
      track.className = "lib-progress";
      track.setAttribute("role", "progressbar");
      track.setAttribute("aria-label", status.label);
      track.setAttribute("aria-valuemin", "0");
      track.setAttribute("aria-valuemax", "100");
      const fill = document.createElement("span");
      fill.className = "lib-progress-fill";
      track.appendChild(fill);
      li.appendChild(track);
      applyProgress(li, status.progress);
      return li;
    }

    const more = document.createElement("button");
    more.type = "button";
    more.className = "lib-more";
    more.setAttribute("aria-label", `Actions for ${item.name}`);
    more.setAttribute("aria-haspopup", "menu");
    more.setAttribute("aria-expanded", "false");
    more.appendChild(icon("ti-dots-vertical"));
    more.addEventListener("click", (e) => {
      e.stopPropagation();
      if (openMenu && openMenu.button === more) closeMenu();
      else showMenu(item, more);
    });
    li.appendChild(more);

    // Double-click the name to download straight away.
    name.addEventListener("dblclick", () => triggerDownload(`/library/file?id=${item.id}`));

    return li;
  }

  /* ─────────────────────────────────────────────
     Row menu
  ───────────────────────────────────────────── */
  function menuItem(label, iconName, onClick, extraClass) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("role", "menuitem");
    btn.className = `lib-menu-item${extraClass ? ` ${extraClass}` : ""}`;
    btn.appendChild(icon(iconName));
    const text = document.createElement("span");
    text.textContent = label;
    btn.appendChild(text);
    btn.addEventListener("click", onClick);
    return btn;
  }

  function showMenu(item, button) {
    closeMenu();

    const menu = document.createElement("div");
    menu.className = "lib-menu";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", `Actions for ${item.name}`);
    menu.addEventListener("click", (e) => e.stopPropagation());

    menu.appendChild(
      menuItem("Download", "ti-download", () => {
        closeMenu();
        triggerDownload(`/library/file?id=${item.id}`);
      }),
    );

    // Export opens a second menu beside this one with the formats this file
    // can be converted to.
    const targets = item.exportTargets || [];
    const exportBtn = menuItem("Export", "ti-transform", () => {
      if (openMenu && openMenu.submenu) closeSubmenu();
      else showSubmenu(item, targets, exportBtn);
    });
    exportBtn.setAttribute("aria-haspopup", "menu");
    exportBtn.setAttribute("aria-expanded", "false");
    exportBtn.appendChild(icon("ti-chevron-right lib-menu-chevron"));
    if (targets.length === 0) {
      exportBtn.disabled = true;
      exportBtn.title = "No other formats for this file";
    }
    exportBtn.addEventListener("keydown", (e) => {
      if (e.key === "ArrowRight" && targets.length > 0) {
        e.preventDefault();
        showSubmenu(item, targets, exportBtn);
      }
    });
    menu.appendChild(exportBtn);

    const sep = document.createElement("div");
    sep.className = "lib-menu-sep";
    menu.appendChild(sep);

    // Deleting removes the file from disk and cannot be undone, so it takes a
    // second click to confirm.
    let armed = false;
    let disarmTimer = null;
    const del = menuItem("Delete", "ti-trash", () => {
      closeSubmenu();
      if (!armed) {
        armed = true;
        del.classList.add("lib-menu-item--armed");
        del.querySelector("span").textContent = "Click again to delete from disk";
        disarmTimer = setTimeout(() => {
          armed = false;
          del.classList.remove("lib-menu-item--armed");
          del.querySelector("span").textContent = "Delete";
        }, 6000);
        return;
      }
      clearTimeout(disarmTimer);
      closeMenu();
      deleteItem(item);
    }, "lib-menu-item--danger");
    menu.appendChild(del);

    document.body.appendChild(menu);
    positionMenu(menu, button);

    button.setAttribute("aria-expanded", "true");
    button.closest(".lib-item").classList.add("lib-item--open");
    openMenu = { el: menu, button };

    const first = menu.querySelector('[role="menuitem"]');
    if (first) first.focus();
  }

  function positionMenu(menu, button) {
    const gap = 6;
    const margin = 8;
    const r = button.getBoundingClientRect();
    const mw = menu.offsetWidth;
    const mh = menu.offsetHeight;

    let left = r.right - mw;
    left = Math.max(margin, Math.min(left, window.innerWidth - mw - margin));

    let top = r.bottom + gap;
    if (top + mh > window.innerHeight - margin) {
      top = Math.max(margin, r.top - mh - gap);
    }

    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  }

  /* ── Export submenu ─────────────────────────── */
  function showSubmenu(item, targets, anchor) {
    if (!openMenu || targets.length === 0) return;
    closeSubmenu();

    const sub = document.createElement("div");
    sub.className = "lib-menu lib-submenu";
    sub.setAttribute("role", "menu");
    sub.setAttribute("aria-label", "Export formats");
    sub.addEventListener("click", (e) => e.stopPropagation());

    targets.forEach((fmt) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("role", "menuitem");
      btn.className = "lib-menu-item lib-format-item";
      btn.textContent = fmt.toUpperCase();
      btn.addEventListener("click", () => {
        closeMenu();
        exportItem(item, fmt);
      });
      sub.appendChild(btn);
    });

    // Up/down moves between formats; left goes back to Export.
    sub.addEventListener("keydown", (e) => {
      const buttons = Array.from(sub.querySelectorAll("button"));
      const i = buttons.indexOf(document.activeElement);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const next = (i + (e.key === "ArrowDown" ? 1 : buttons.length - 1)) % buttons.length;
        buttons[next].focus();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        closeSubmenu();
        anchor.focus();
      }
    });

    document.body.appendChild(sub);
    positionSubmenu(sub, openMenu.el, anchor);
    anchor.setAttribute("aria-expanded", "true");
    anchor.classList.add("lib-menu-item--open");
    openMenu.submenu = { el: sub, anchor };
    sub.querySelector("button").focus();
  }

  /** Beside the main menu, level with the Export item; flips left if there is no room. */
  function positionSubmenu(sub, menu, anchor) {
    // Flush against the main menu, overlapping by the 1px border so the two
    // borders read as a single line rather than a doubled one.
    const overlap = 1;
    const margin = 8;
    const m = menu.getBoundingClientRect();
    const a = anchor.getBoundingClientRect();
    const sw = sub.offsetWidth;
    const sh = sub.offsetHeight;

    let left = m.right - overlap;
    if (left + sw > window.innerWidth - margin) left = Math.max(margin, m.left - sw + overlap);

    // Line the first format up with the Export item (past the menu's border and padding).
    let top = a.top - sub.clientTop - (sub.firstElementChild ? sub.firstElementChild.offsetTop : 0);
    top = Math.max(margin, Math.min(top, window.innerHeight - sh - margin));

    sub.style.left = `${left}px`;
    sub.style.top = `${top}px`;
  }

  function closeSubmenu() {
    if (!openMenu || !openMenu.submenu) return;
    const { el, anchor } = openMenu.submenu;
    openMenu.submenu = null;
    el.remove();
    anchor.setAttribute("aria-expanded", "false");
    anchor.classList.remove("lib-menu-item--open");
  }

  function closeMenu() {
    if (!openMenu) return;
    closeSubmenu();
    const { el, button } = openMenu;
    openMenu = null;
    el.remove();
    button.setAttribute("aria-expanded", "false");
    const row = button.closest(".lib-item");
    if (row) row.classList.remove("lib-item--open");
  }

  /* ─────────────────────────────────────────────
     Actions
  ───────────────────────────────────────────── */
  /** Sets a busy row's bar: a fraction 0..1 fills it, null makes it indeterminate. */
  function applyProgress(row, fraction) {
    const track = row && row.querySelector(".lib-progress");
    if (!track) return;
    const fill = track.querySelector(".lib-progress-fill");
    const known = typeof fraction === "number";
    track.classList.toggle("lib-progress--indeterminate", !known);
    fill.style.width = known ? `${Math.round(fraction * 100)}%` : "";
    if (known) track.setAttribute("aria-valuenow", String(Math.round(fraction * 100)));
    else track.removeAttribute("aria-valuenow");
  }

  /** Updates the bar in place - re-rendering the list would close an open menu. */
  function updateBusyProgress(id, fraction) {
    const status = busy.get(id);
    if (!status) return;
    status.progress = fraction;
    applyProgress(listEl.querySelector(`.lib-item[data-id="${id}"]`), fraction);
  }

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async function exportItem(item, fmt) {
    busy.set(item.id, { label: `Converting to ${fmt.toUpperCase()}…`, progress: null });
    render();
    try {
      const res = await fetch(
        `/library/export?id=${encodeURIComponent(item.id)}&format=${encodeURIComponent(fmt)}`,
        { method: "POST" },
      );
      const started = await res.json().catch(() => ({}));
      if (!res.ok || !started.job) throw new Error(started.error || "Export failed.");

      // The server converts in the background; ask how far it has got.
      let job;
      for (;;) {
        await wait(500);
        const statusRes = await fetch(`/library/export/status?job=${encodeURIComponent(started.job)}`);
        job = await statusRes.json().catch(() => ({}));
        if (!statusRes.ok) throw new Error(job.error || "Lost track of the export.");
        updateBusyProgress(item.id, job.progress);
        if (job.state !== "running") break;
      }
      if (job.state !== "done") throw new Error(job.error || "Export failed.");

      await wait(250); // let the full bar be seen before the row returns to normal
      toast(`Exported ${job.name}`);
      triggerDownload(`/library/file?id=${job.id}`);
    } catch (err) {
      toast(err.message || "Export failed.", "error");
    } finally {
      busy.delete(item.id);
      await refresh();
    }
  }

  async function deleteItem(item) {
    try {
      const res = await fetch(`/library/item?id=${encodeURIComponent(item.id)}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not delete the file.");
      toast(`Deleted ${item.name}`);
      // The activity panel may still be offering this file through its Save
      // button; tell it, so it can clear itself rather than link to nothing.
      window.dispatchEvent(
        new CustomEvent("webdlp:file-deleted", { detail: { url: item.url, name: item.name } }),
      );
    } catch (err) {
      toast(err.message || "Could not delete the file.", "error");
    }
    await refresh();
  }

  /* ─────────────────────────────────────────────
     Init
  ───────────────────────────────────────────── */
  function init() {
    listEl = document.getElementById("library-list");
    emptyEl = document.getElementById("library-empty");
    countEl = document.getElementById("library-count");
    if (!listEl) return;

    document.addEventListener("click", closeMenu);
    window.addEventListener("resize", closeMenu);
    listEl.addEventListener("scroll", closeMenu);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && openMenu && openMenu.submenu) {
        const anchor = openMenu.submenu.anchor;
        closeSubmenu();
        anchor.focus();
      } else if (e.key === "Escape" && openMenu) {
        const button = openMenu.button;
        closeMenu();
        button.focus();
      }
    });

    refresh();
  }

  window.webdlpLibrary = {
    refresh: () => (listEl ? refresh() : Promise.resolve()),
    toast,
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
