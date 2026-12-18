(() => {
  "use strict";

  const SHEET_COLUMN_ALIASES = {
    title: ["title", "name", "video title", "movie"],
    link: ["link", "url", "video link", "video url", "drive link", "mega link"],
    category: ["category", "genre", "type", "folder"],
    thumbnail: ["thumbnail", "thumbnail url", "thumb", "poster", "image"],
    notes: ["notes", "note", "description", "desc", "details"],
  };

  const state = {
    videos: [],
    categories: [],
    searchQuery: "",
    activeCategory: "All",
    activeSource: "all",
    isLoading: false,
    loadError: "",
  };

  const dom = {
    videoGrid: document.getElementById("videoGrid"),
    categoryBar: document.getElementById("categoryBar"),
    emptyState: document.getElementById("emptyState"),
    emptyTitle: document.getElementById("emptyTitle"),
    emptyMessage: document.getElementById("emptyMessage"),
    retryBtn: document.getElementById("retryBtn"),
    videoCount: document.getElementById("videoCount"),
    searchInput: document.getElementById("searchInput"),
    sourceFilterBtns: document.querySelectorAll(".filter-chip[data-source]"),
    refreshBtn: document.getElementById("refreshBtn"),

    playerModal: document.getElementById("playerModal"),
    playerTitle: document.getElementById("playerTitle"),
    playerSourceBadge: document.getElementById("playerSourceBadge"),
    playerCategoryBadge: document.getElementById("playerCategoryBadge"),
    playerStage: document.getElementById("playerStage"),
    playerNotes: document.getElementById("playerNotes"),
    playerExternalLink: document.getElementById("playerExternalLink"),

    toast: document.getElementById("toast"),
  };

  let toastTimer = null;

  // ---------- URL Parsing & Conversion ----------

  function normalizeUrlInput(raw) {
    const trimmed = String(raw || "").trim();
    if (!trimmed) return "";
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (/^(drive\.google\.com|mega\.nz|docs\.google\.com|script\.google\.com)\b/i.test(trimmed)) {
      return `https://${trimmed}`;
    }
    return trimmed;
  }

  function extractGoogleDriveId(urlObj) {
    const fileMatch = urlObj.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]{4,})/);
    if (fileMatch) return fileMatch[1];

    const idParam = urlObj.searchParams.get("id");
    if (idParam && /^[a-zA-Z0-9_-]{4,}$/.test(idParam)) {
      return idParam;
    }

    return null;
  }

  /**
   * Parses a Google Drive or MEGA share link into a playable embed definition.
   */
  function parseVideoLink(rawInput) {
    const normalized = normalizeUrlInput(rawInput);
    if (!normalized) {
      return { valid: false, error: "Empty video link." };
    }

    let urlObj;
    try {
      urlObj = new URL(normalized);
    } catch {
      return { valid: false, error: "Invalid URL." };
    }

    if (urlObj.protocol !== "http:" && urlObj.protocol !== "https:") {
      return { valid: false, error: "Unsupported URL protocol." };
    }

    const host = urlObj.hostname.toLowerCase();

    if (host === "drive.google.com") {
      const fileId = extractGoogleDriveId(urlObj);
      if (!fileId) {
        return { valid: false, error: "Missing Google Drive file ID." };
      }
      return {
        valid: true,
        source: "Drive",
        embedUrl: `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/preview`,
        normalizedUrl: urlObj.href,
      };
    }

    if (host === "mega.nz" || host === "www.mega.nz") {
      const hash = urlObj.hash || "";

      const pathMatch = urlObj.pathname.match(/^\/(?:file|embed)\/([a-zA-Z0-9_-]+)\/?$/);
      if (pathMatch) {
        const id = pathMatch[1];
        const key = hash.startsWith("#") ? hash.slice(1).trim() : "";
        if (!key || !/^[a-zA-Z0-9_-]+$/.test(key)) {
          return { valid: false, error: "Missing MEGA decryption key (#KEY)." };
        }
        return {
          valid: true,
          source: "MEGA",
          embedUrl: `https://mega.nz/embed/${id}#${key}`,
          normalizedUrl: urlObj.href,
        };
      }

      const legacyMatch = hash.match(/^#!([a-zA-Z0-9_-]+)!([a-zA-Z0-9_-]+)$/);
      if (legacyMatch) {
        const [, id, key] = legacyMatch;
        return {
          valid: true,
          source: "MEGA",
          embedUrl: `https://mega.nz/embed/${id}#${key}`,
          normalizedUrl: urlObj.href,
        };
      }

      return { valid: false, error: "Invalid MEGA link format." };
    }

    return { valid: false, error: "Unsupported video host." };
  }

  /**
   * Parses an optional thumbnail URL.
   * Converts Google Drive image links to https://drive.google.com/thumbnail?id=<ID>&sz=w600.
   */
  function parseThumbnailUrl(rawInput) {
    const trimmed = String(rawInput || "").trim();
    if (!trimmed) return "";

    if (/^[a-zA-Z0-9_./-]+\.(png|jpe?g|webp|gif|avif|svg)(\?.*)?$/i.test(trimmed)) {
      return trimmed;
    }

    const normalized = normalizeUrlInput(trimmed);
    let urlObj;
    try {
      urlObj = new URL(normalized);
    } catch {
      return "";
    }

    if (urlObj.protocol !== "http:" && urlObj.protocol !== "https:") {
      return "";
    }

    if (urlObj.hostname.toLowerCase() === "drive.google.com") {
      const id = extractGoogleDriveId(urlObj);
      return id ? `https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w600` : "";
    }

    return urlObj.href;
  }

  // ---------- Google Sheet URL & Parsing ----------

  function resolveSheetFetchTarget(rawInput) {
    const normalized = normalizeUrlInput(rawInput);
    if (!normalized) {
      return { valid: false, error: "Google Sheet URL is not configured." };
    }

    let urlObj;
    try {
      urlObj = new URL(normalized);
    } catch {
      return { valid: false, error: "Configured Google Sheet URL is invalid." };
    }

    const host = urlObj.hostname.toLowerCase();
    const path = urlObj.pathname;

    if (host === "script.google.com" && /\/macros\/s\/[a-zA-Z0-9_-]+\/(exec|dev)\b/.test(path)) {
      return { valid: true, fetchUrl: urlObj.href, mode: "json" };
    }

    if (host === "docs.google.com" && path.includes("/spreadsheets/")) {
      if (path.includes("/spreadsheets/d/e/")) {
        const pubUrl = new URL(urlObj.href);
        pubUrl.pathname = pubUrl.pathname.replace(/\/pubhtml\/?$/i, "/pub");
        pubUrl.searchParams.set("output", "csv");
        pubUrl.hash = "";
        return { valid: true, fetchUrl: pubUrl.href, mode: "csv" };
      }

      const idMatch = path.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
      if (!idMatch) {
        return { valid: false, error: "Could not find a Google Sheet ID in the URL." };
      }

      let gid = urlObj.searchParams.get("gid") || "";
      if (!gid && urlObj.hash) {
        const gidMatch = urlObj.hash.match(/gid=(\d+)/);
        if (gidMatch) gid = gidMatch[1];
      }

      const csvUrl = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(
        idMatch[1]
      )}/gviz/tq?tqx=out:csv${gid ? `&gid=${encodeURIComponent(gid)}` : ""}`;
      return { valid: true, fetchUrl: csvUrl, mode: "csv" };
    }

    if (path.toLowerCase().endsWith(".json")) {
      return { valid: true, fetchUrl: urlObj.href, mode: "json" };
    }

    return { valid: true, fetchUrl: urlObj.href, mode: "csv" };
  }

  function parseCsv(text) {
    const rows = [];
    let currentRow = [];
    let currentField = "";
    let inQuotes = false;
    const clean = String(text || "").replace(/^\uFEFF/, "");

    for (let i = 0; i < clean.length; i += 1) {
      const ch = clean[i];
      const next = clean[i + 1];

      if (inQuotes) {
        if (ch === '"' && next === '"') {
          currentField += '"';
          i += 1;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          currentField += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        currentRow.push(currentField);
        currentField = "";
      } else if (ch === "\r" && next === "\n") {
        currentRow.push(currentField);
        rows.push(currentRow);
        currentRow = [];
        currentField = "";
        i += 1;
      } else if (ch === "\n" || ch === "\r") {
        currentRow.push(currentField);
        rows.push(currentRow);
        currentRow = [];
        currentField = "";
      } else {
        currentField += ch;
      }
    }

    if (currentField.length > 0 || currentRow.length > 0) {
      currentRow.push(currentField);
      rows.push(currentRow);
    }

    return rows.filter((r) => r.some((cell) => cell.trim() !== ""));
  }

  function detectSheetColumnMap(headerRow) {
    const map = { title: -1, link: -1, category: -1, thumbnail: -1, notes: -1 };
    const normalized = headerRow.map((h) => h.trim().toLowerCase());

    normalized.forEach((col, idx) => {
      for (const field of Object.keys(SHEET_COLUMN_ALIASES)) {
        if (map[field] === -1 && SHEET_COLUMN_ALIASES[field].includes(col)) {
          map[field] = idx;
          break;
        }
      }
    });

    const hasHeader = map.link !== -1 || map.title !== -1;
    if (!hasHeader) {
      return {
        hasHeader: false,
        map: { title: 0, link: 1, category: 2, thumbnail: 3, notes: 4 },
      };
    }

    if (map.title === -1) map.title = 0;
    if (map.link === -1) map.link = 1;
    return { hasHeader: true, map };
  }

  function normalizeSheetVideoItem({ rawTitle, rawLink, rawCategory, rawThumb, rawNotes }, idx, rowLabel) {
    const title = String(rawTitle || "").trim();
    const link = String(rawLink || "").trim();
    if (!title && !link) return null;

    const parsedLink = parseVideoLink(link);
    if (!parsedLink.valid) {
      console.warn(`Skipped Sheet row ${rowLabel}: ${parsedLink.error}`);
      return null;
    }

    const category = String(rawCategory || "").trim() || "Uncategorized";
    const notes = String(rawNotes || "").trim().slice(0, 400);

    return {
      id: `sheet_${idx}_${parsedLink.source.toLowerCase()}`,
      title: (title || `Untitled ${parsedLink.source} Video`).slice(0, 140),
      source: parsedLink.source,
      originalUrl: parsedLink.normalizedUrl,
      embedUrl: parsedLink.embedUrl,
      category,
      thumbnailUrl: parseThumbnailUrl(rawThumb),
      notes,
    };
  }

  function parseSheetCsv(csvText) {
    const rows = parseCsv(csvText);
    if (rows.length === 0) return [];

    const { hasHeader, map } = detectSheetColumnMap(rows[0]);
    const dataRows = hasHeader ? rows.slice(1) : rows;
    const videos = [];

    dataRows.forEach((row, idx) => {
      const video = normalizeSheetVideoItem(
        {
          rawTitle: row[map.title],
          rawLink: row[map.link],
          rawCategory: map.category !== -1 ? row[map.category] : "",
          rawThumb: map.thumbnail !== -1 ? row[map.thumbnail] : "",
          rawNotes: map.notes !== -1 ? row[map.notes] : "",
        },
        idx,
        idx + (hasHeader ? 2 : 1)
      );
      if (video) {
        videos.push(video);
      }
    });

    return videos;
  }

  function pickFieldValue(obj, aliases) {
    for (const [key, val] of Object.entries(obj)) {
      if (aliases.includes(String(key).trim().toLowerCase())) {
        return val;
      }
    }
    return "";
  }

  function parseSheetJson(jsonText) {
    const parsed = JSON.parse(jsonText);
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.videos)
      ? parsed.videos
      : Array.isArray(parsed?.data)
      ? parsed.data
      : null;

    if (!list) {
      throw new Error("INVALID_JSON_SHAPE");
    }

    const videos = [];

    list.forEach((item, idx) => {
      if (!item || typeof item !== "object") return;
      const video = normalizeSheetVideoItem(
        {
          rawTitle: pickFieldValue(item, SHEET_COLUMN_ALIASES.title),
          rawLink: pickFieldValue(item, SHEET_COLUMN_ALIASES.link),
          rawCategory: pickFieldValue(item, SHEET_COLUMN_ALIASES.category),
          rawThumb: pickFieldValue(item, SHEET_COLUMN_ALIASES.thumbnail),
          rawNotes: pickFieldValue(item, SHEET_COLUMN_ALIASES.notes),
        },
        idx,
        idx + 2
      );
      if (video) {
        videos.push(video);
      }
    });

    return videos;
  }

  // ---------- Fetching ----------

  function dedupeCategories(list) {
    const seen = new Set();
    const out = [];
    for (const item of list) {
      const clean = String(item || "").trim();
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(clean);
      }
    }
    return out;
  }

  async function fetchSheetLibrary({ showUpdatedToast = false } = {}) {
    const target = resolveSheetFetchTarget(window.GOOGLE_SHEET_URL);
    if (!target.valid) {
      state.loadError = target.error;
      renderAll();
      return;
    }

    state.isLoading = true;
    state.loadError = "";
    dom.refreshBtn.disabled = true;
    dom.refreshBtn.classList.add("is-spinning");
    renderAll();

    try {
      const response = await fetch(target.fetchUrl);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const text = await response.text();
      if (/Script function not found:\s*doGet/i.test(text)) {
        throw new Error("MISSING_DO_GET");
      }
      if (/^\s*<!doctype html|^\s*<html/i.test(text)) {
        throw new Error("PRIVATE_OR_HTML");
      }

      const trimmed = text.trim();
      const isJson = target.mode === "json" || trimmed.startsWith("[") || trimmed.startsWith("{");
      const videos = isJson ? parseSheetJson(trimmed) : parseSheetCsv(text);

      state.videos = videos;
      state.categories = dedupeCategories(videos.map((v) => v.category));
      if (state.activeCategory !== "All" && !state.categories.includes(state.activeCategory)) {
        state.activeCategory = "All";
      }

      if (showUpdatedToast) {
        showToast(`Synced ${videos.length} ${videos.length === 1 ? "video" : "videos"}`);
      }
    } catch (err) {
      state.loadError =
        err && err.message === "MISSING_DO_GET"
          ? "Apps Script error: 'Script function not found: doGet'."
          : err && err.message === "PRIVATE_OR_HTML"
          ? "Google returned an HTML page instead of data. Ensure your Apps Script deployment access is set to 'Anyone'."
          : "Could not load videos from Google Sheet. Check your connection and try again.";

      if (showUpdatedToast) {
        showToast(state.loadError);
      }
    } finally {
      state.isLoading = false;
      dom.refreshBtn.disabled = false;
      dom.refreshBtn.classList.remove("is-spinning");
      renderAll();
    }
  }

  // ---------- Rendering ----------

  function getFilteredVideos() {
    const q = state.searchQuery.trim().toLowerCase();
    return state.videos.filter((video) => {
      if (state.activeSource !== "all" && video.source !== state.activeSource) {
        return false;
      }
      if (state.activeCategory !== "All" && video.category !== state.activeCategory) {
        return false;
      }
      if (q) {
        const hay = `${video.title} ${video.category} ${video.notes || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderCategoryBar() {
    const chips = ["All", ...state.categories];
    dom.categoryBar.innerHTML = "";

    for (const cat of chips) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `category-chip${state.activeCategory === cat ? " active" : ""}`;
      btn.textContent = cat;
      btn.addEventListener("click", () => {
        state.activeCategory = cat;
        renderAll();
      });
      dom.categoryBar.appendChild(btn);
    }
  }

  function createSourceBadge(source, extraClass = "") {
    const span = document.createElement("span");
    const sourceClass = source === "MEGA" ? "badge-mega" : "badge-drive";
    span.className = `badge ${sourceClass}${extraClass ? ` ${extraClass}` : ""}`;
    span.textContent = source;
    return span;
  }

  function createPlaceholderNode(video) {
    const placeholder = document.createElement("div");
    placeholder.className = "card-placeholder";
    placeholder.dataset.source = video.source;

    const reel = document.createElement("div");
    reel.className = "placeholder-reel";
    reel.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <rect x="2" y="4" width="20" height="16" rx="3"></rect>
        <polygon points="10 9 16 12 10 15 10 9" fill="currentColor" stroke="none"></polygon>
      </svg>
    `;

    const label = document.createElement("span");
    label.className = "placeholder-title";
    label.textContent = video.title;

    placeholder.append(reel, label);
    return placeholder;
  }

  function createPlayOverlay() {
    const overlay = document.createElement("div");
    overlay.className = "play-overlay";
    overlay.innerHTML = `
      <span class="play-circle" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="currentColor">
          <polygon points="7 5 19 12 7 19 7 5"></polygon>
        </svg>
      </span>
    `;
    return overlay;
  }

  function buildVideoCard(video) {
    const card = document.createElement("article");
    card.className = "video-card";

    const thumbBtn = document.createElement("button");
    thumbBtn.type = "button";
    thumbBtn.className = "card-thumb-btn";
    thumbBtn.setAttribute("aria-label", `Play ${video.title}`);
    thumbBtn.addEventListener("click", () => openPlayerModal(video.id));

    thumbBtn.appendChild(createSourceBadge(video.source, "card-source-badge"));

    if (video.thumbnailUrl) {
      const img = document.createElement("img");
      img.className = "card-thumb-img";
      img.src = video.thumbnailUrl;
      img.alt = `${video.title} thumbnail`;
      img.loading = "lazy";
      img.addEventListener("error", () => {
        img.replaceWith(createPlaceholderNode(video));
      });
      thumbBtn.appendChild(img);
    } else {
      thumbBtn.appendChild(createPlaceholderNode(video));
    }

    thumbBtn.appendChild(createPlayOverlay());

    const body = document.createElement("div");
    body.className = "card-body";

    const metaRow = document.createElement("div");
    metaRow.className = "card-meta-row";

    const catPill = document.createElement("span");
    catPill.className = "category-pill";
    catPill.textContent = video.category || "Uncategorized";
    metaRow.appendChild(catPill);

    const titleHeading = document.createElement("h3");
    titleHeading.className = "card-title";
    const titleBtn = document.createElement("button");
    titleBtn.type = "button";
    titleBtn.className = "card-title-btn";
    titleBtn.textContent = video.title;
    titleBtn.addEventListener("click", () => openPlayerModal(video.id));
    titleHeading.appendChild(titleBtn);

    body.append(metaRow, titleHeading);

    if (video.notes) {
      const notes = document.createElement("p");
      notes.className = "card-notes";
      notes.textContent = video.notes;
      body.appendChild(notes);
    }

    const footer = document.createElement("div");
    footer.className = "card-footer";

    const watchBtn = document.createElement("button");
    watchBtn.type = "button";
    watchBtn.className = "watch-btn";
    watchBtn.textContent = "Watch";
    watchBtn.addEventListener("click", () => openPlayerModal(video.id));

    footer.appendChild(watchBtn);
    body.appendChild(footer);

    card.append(thumbBtn, body);
    return card;
  }

  function renderGrid() {
    const filtered = getFilteredVideos();
    const total = state.videos.length;

    if (state.isLoading && total === 0) {
      dom.videoCount.textContent = "Loading...";
    } else {
      dom.videoCount.textContent =
        filtered.length === total
          ? `${total} ${total === 1 ? "video" : "videos"}`
          : `${filtered.length} of ${total}`;
    }

    dom.videoGrid.innerHTML = "";

    if (filtered.length === 0) {
      dom.emptyState.classList.remove("hidden");
      if (state.isLoading && total === 0) {
        dom.emptyTitle.textContent = "Loading videos...";
        dom.emptyMessage.textContent = "Fetching your library from Google Sheet.";
        dom.retryBtn.classList.add("hidden");
      } else if (state.loadError && total === 0) {
        dom.emptyTitle.textContent = "Could not load Google Sheet";
        dom.emptyMessage.textContent = state.loadError;
        dom.retryBtn.classList.remove("hidden");
      } else if (total === 0) {
        dom.emptyTitle.textContent = "No videos in Google Sheet";
        dom.emptyMessage.textContent =
          "Add Google Drive or MEGA links to your Google Sheet, then click Refresh.";
        dom.retryBtn.classList.remove("hidden");
      } else {
        dom.emptyTitle.textContent = "No matching videos";
        dom.emptyMessage.textContent = "Try clearing your search or switching category/source filters.";
        dom.retryBtn.classList.add("hidden");
      }
      return;
    }

    dom.emptyState.classList.add("hidden");
    const frag = document.createDocumentFragment();
    for (const video of filtered) {
      frag.appendChild(buildVideoCard(video));
    }
    dom.videoGrid.appendChild(frag);
  }

  function renderAll() {
    renderCategoryBar();
    renderGrid();
  }

  // ---------- Player Modal ----------

  function buildEmbedIframe(video) {
    const iframe = document.createElement("iframe");
    iframe.src = video.embedUrl;
    iframe.title = video.title;
    iframe.loading = "eager";
    iframe.referrerPolicy = "strict-origin-when-cross-origin";

    if (video.source === "Drive") {
      iframe.setAttribute("allow", "autoplay; fullscreen");
      iframe.setAttribute("allowfullscreen", "");
    } else {
      iframe.setAttribute("allowfullscreen", "");
    }

    return iframe;
  }

  function openPlayerModal(id) {
    const video = state.videos.find((v) => v.id === id);
    if (!video) return;

    dom.playerTitle.textContent = video.title;

    const badgeClass = video.source === "MEGA" ? "badge-mega" : "badge-drive";
    dom.playerSourceBadge.className = `badge ${badgeClass}`;
    dom.playerSourceBadge.textContent = video.source;

    dom.playerCategoryBadge.textContent = video.category || "Uncategorized";

    dom.playerNotes.textContent = video.notes || "";
    dom.playerNotes.classList.toggle("hidden", !video.notes);

    dom.playerExternalLink.href = video.originalUrl || video.embedUrl;

    dom.playerStage.innerHTML = "";
    dom.playerStage.appendChild(buildEmbedIframe(video));

    dom.playerModal.classList.remove("hidden");
    document.body.style.overflow = "hidden";
  }

  function closePlayerModal() {
    dom.playerStage.innerHTML = "";
    dom.playerModal.classList.add("hidden");
    document.body.style.overflow = "";
  }

  // ---------- Toast ----------

  function showToast(message) {
    dom.toast.textContent = message;
    dom.toast.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      dom.toast.classList.add("hidden");
    }, 2800);
  }

  // ---------- Events ----------

  function bindEvents() {
    dom.refreshBtn.addEventListener("click", () => fetchSheetLibrary({ showUpdatedToast: true }));
    dom.retryBtn.addEventListener("click", () => fetchSheetLibrary({ showUpdatedToast: true }));

    dom.searchInput.addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      renderGrid();
    });

    dom.sourceFilterBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        dom.sourceFilterBtns.forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.activeSource = btn.dataset.source || "all";
        renderGrid();
      });
    });

    document.querySelectorAll('[data-close-modal="playerModal"]').forEach((btn) => {
      btn.addEventListener("click", closePlayerModal);
    });

    dom.playerModal.addEventListener("click", (e) => {
      if (e.target === dom.playerModal) closePlayerModal();
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !dom.playerModal.classList.contains("hidden")) {
        closePlayerModal();
      }
    });
  }

  // ---------- Init ----------

  bindEvents();
  fetchSheetLibrary({ showUpdatedToast: false });
})();
