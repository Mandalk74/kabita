(() => {
  "use strict";

  const STORAGE_KEYS = {
    VIDEOS: "kabita_cinema_videos_v1",
    CATEGORIES: "kabita_cinema_categories_v1",
    DISMISSED_MANUAL: "kabita_cinema_dismissed_manual_v1",
  };

  const DEFAULT_CATEGORIES = [
    "Movies",
    "Drama",
    "Music",
    "Documentaries",
    "Favorites",
    "Uncategorized",
  ];

  const CUSTOM_CATEGORY_VALUE = "__custom__";

  const state = {
    videos: [],
    categories: [...DEFAULT_CATEGORIES],
    dismissedManualUrls: [],
    searchQuery: "",
    activeCategory: "All",
    activeSource: "all",
    pendingDeleteId: null,
    activePlayerId: null,
  };

  // DOM Elements
  const dom = {
    videoGrid: document.getElementById("videoGrid"),
    categoryBar: document.getElementById("categoryBar"),
    emptyState: document.getElementById("emptyState"),
    emptyTitle: document.getElementById("emptyTitle"),
    emptyMessage: document.getElementById("emptyMessage"),
    emptyAddBtn: document.getElementById("emptyAddBtn"),
    videoCount: document.getElementById("videoCount"),
    searchInput: document.getElementById("searchInput"),
    sourceFilterBtns: document.querySelectorAll(".filter-chip[data-source]"),
    addVideoBtn: document.getElementById("addVideoBtn"),
    exportBtn: document.getElementById("exportBtn"),
    importInput: document.getElementById("importInput"),

    // Form Modal
    formModal: document.getElementById("formModal"),
    formModalTitle: document.getElementById("formModalTitle"),
    videoForm: document.getElementById("videoForm"),
    videoId: document.getElementById("videoId"),
    videoTitle: document.getElementById("videoTitle"),
    videoLink: document.getElementById("videoLink"),
    videoCategory: document.getElementById("videoCategory"),
    customCategoryGroup: document.getElementById("customCategoryGroup"),
    customCategoryInput: document.getElementById("customCategoryInput"),
    videoThumbnail: document.getElementById("videoThumbnail"),
    videoNotes: document.getElementById("videoNotes"),
    detectedSourceBadge: document.getElementById("detectedSourceBadge"),
    titleError: document.getElementById("titleError"),
    linkError: document.getElementById("linkError"),
    categoryError: document.getElementById("categoryError"),
    thumbnailError: document.getElementById("thumbnailError"),
    saveVideoBtn: document.getElementById("saveVideoBtn"),

    // Player Modal
    playerModal: document.getElementById("playerModal"),
    playerTitle: document.getElementById("playerTitle"),
    playerSourceBadge: document.getElementById("playerSourceBadge"),
    playerCategoryBadge: document.getElementById("playerCategoryBadge"),
    playerStage: document.getElementById("playerStage"),
    playerNotes: document.getElementById("playerNotes"),
    playerExternalLink: document.getElementById("playerExternalLink"),
    playerEditBtn: document.getElementById("playerEditBtn"),
    playerDeleteBtn: document.getElementById("playerDeleteBtn"),

    // Delete Modal
    deleteModal: document.getElementById("deleteModal"),
    deleteVideoTitle: document.getElementById("deleteVideoTitle"),
    confirmDeleteBtn: document.getElementById("confirmDeleteBtn"),

    toast: document.getElementById("toast"),
  };

  let toastTimer = null;

  // ---------- URL Parsing & Conversion ----------

  function normalizeUrlInput(raw) {
    const trimmed = String(raw || "").trim();
    if (!trimmed) return "";
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (/^(drive\.google\.com|mega\.nz)\b/i.test(trimmed)) {
      return `https://${trimmed}`;
    }
    return trimmed;
  }

  function extractGoogleDriveId(urlObj) {
    const path = urlObj.pathname;
    // Matches /file/d/<ID>/view, /file/d/<ID>/preview, /file/d/<ID>
    const fileMatch = path.match(/\/file\/d\/([a-zA-Z0-9_-]{4,})/);
    if (fileMatch) return fileMatch[1];

    // Matches /open?id=<ID>, /uc?id=<ID>, /thumbnail?id=<ID>
    const idParam = urlObj.searchParams.get("id");
    if (idParam && /^[a-zA-Z0-9_-]{4,}$/.test(idParam)) {
      return idParam;
    }

    return null;
  }

  /**
   * Parses a Google Drive or MEGA share link into a playable embed definition.
   * Returns { valid: true, source: "Drive" | "MEGA", embedUrl, normalizedUrl }
   * or { valid: false, error: string }.
   */
  function parseVideoLink(rawInput) {
    const normalized = normalizeUrlInput(rawInput);
    if (!normalized) {
      return { valid: false, error: "Please enter a Google Drive or MEGA video link." };
    }

    let urlObj;
    try {
      urlObj = new URL(normalized);
    } catch {
      return {
        valid: false,
        error: "That does not look like a valid URL. Include https:// and a full share link.",
      };
    }

    if (urlObj.protocol !== "http:" && urlObj.protocol !== "https:") {
      return { valid: false, error: "Only http:// and https:// links are supported." };
    }

    const host = urlObj.hostname.toLowerCase();

    // Google Drive
    if (host === "drive.google.com") {
      const fileId = extractGoogleDriveId(urlObj);
      if (!fileId) {
        return {
          valid: false,
          error:
            "Could not extract a Google Drive file ID. Use a link like https://drive.google.com/file/d/<ID>/view or https://drive.google.com/open?id=<ID>.",
        };
      }
      return {
        valid: true,
        source: "Drive",
        embedUrl: `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/preview`,
        normalizedUrl: urlObj.href,
      };
    }

    // MEGA
    if (host === "mega.nz" || host === "www.mega.nz") {
      const hash = urlObj.hash || "";

      // Modern format: /file/<ID>#<KEY> or /embed/<ID>#<KEY>
      const pathMatch = urlObj.pathname.match(/^\/(?:file|embed)\/([a-zA-Z0-9_-]+)\/?$/);
      if (pathMatch) {
        const id = pathMatch[1];
        const key = hash.startsWith("#") ? hash.slice(1).trim() : "";
        if (!key || !/^[a-zA-Z0-9_-]+$/.test(key)) {
          return {
            valid: false,
            error:
              "MEGA link is missing its decryption key (#KEY). Use https://mega.nz/file/<ID>#<KEY> or https://mega.nz/embed/<ID>#<KEY>.",
          };
        }
        return {
          valid: true,
          source: "MEGA",
          embedUrl: `https://mega.nz/embed/${id}#${key}`,
          normalizedUrl: urlObj.href,
        };
      }

      // Legacy format support: /#!<ID>!<KEY>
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

      return {
        valid: false,
        error:
          "Could not parse MEGA link. Expected https://mega.nz/file/<ID>#<KEY> or https://mega.nz/embed/<ID>#<KEY>.",
      };
    }

    return {
      valid: false,
      error: "Unsupported host. Please paste a Google Drive (drive.google.com) or MEGA (mega.nz) link.",
    };
  }

  /**
   * Parses an optional thumbnail URL.
   * Converts Google Drive image links to https://drive.google.com/thumbnail?id=<ID>&sz=w600.
   */
  function parseThumbnailUrl(rawInput) {
    const trimmed = String(rawInput || "").trim();
    if (!trimmed) {
      return { valid: true, url: "" };
    }

    const normalized = normalizeUrlInput(trimmed);
    let urlObj;
    try {
      urlObj = new URL(normalized);
    } catch {
      return {
        valid: false,
        error: "Thumbnail URL is invalid. Leave it blank or enter a valid image link.",
      };
    }

    if (urlObj.protocol !== "http:" && urlObj.protocol !== "https:") {
      return { valid: false, error: "Thumbnail URL must start with http:// or https://." };
    }

    if (urlObj.hostname.toLowerCase() === "drive.google.com") {
      const id = extractGoogleDriveId(urlObj);
      if (!id) {
        return {
          valid: false,
          error: "Could not read Google Drive image ID from the thumbnail link.",
        };
      }
      return {
        valid: true,
        url: `https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w600`,
      };
    }

    return { valid: true, url: urlObj.href };
  }

  // ---------- Storage ----------

  function loadManualVideosFromHtml(dismissedSet, existingEmbedSet) {
    const rawList = Array.isArray(window.MANUAL_VIDEOS) ? window.MANUAL_VIDEOS : [];
    const manualVideos = [];

    rawList.forEach((item, index) => {
      if (!item || typeof item !== "object") return;
      const title = String(item.title || "").trim();
      const rawLink = String(item.link || "").trim();
      if (!title || !rawLink) return;

      const parsedLink = parseVideoLink(rawLink);
      if (!parsedLink.valid) {
        console.warn(`Skipped invalid manual video #${index + 1} ("${title}"): ${parsedLink.error}`);
        return;
      }

      if (dismissedSet.has(parsedLink.embedUrl) || existingEmbedSet.has(parsedLink.embedUrl)) {
        return;
      }

      const parsedThumb = parseThumbnailUrl(item.thumbnail || "");
      const category = String(item.category || "Uncategorized").trim() || "Uncategorized";
      const notes = String(item.notes || "").trim().slice(0, 400);

      manualVideos.push({
        id: `manual_${index}_${parsedLink.source.toLowerCase()}`,
        title: title.slice(0, 140),
        source: parsedLink.source,
        originalUrl: parsedLink.normalizedUrl,
        embedUrl: parsedLink.embedUrl,
        category,
        thumbnailUrl: parsedThumb.valid ? parsedThumb.url : "",
        notes,
        isManual: true,
        manualKey: parsedLink.embedUrl,
      });

      existingEmbedSet.add(parsedLink.embedUrl);
    });

    return manualVideos;
  }

  function loadState() {
    let userVideos = [];
    try {
      const rawVideos = localStorage.getItem(STORAGE_KEYS.VIDEOS);
      if (rawVideos) {
        const parsed = JSON.parse(rawVideos);
        if (Array.isArray(parsed)) {
          userVideos = parsed.filter(
            (v) => v && typeof v.id === "string" && typeof v.title === "string" && typeof v.embedUrl === "string"
          );
        }
      }
    } catch {
      userVideos = [];
    }

    try {
      const rawDismissed = localStorage.getItem(STORAGE_KEYS.DISMISSED_MANUAL);
      if (rawDismissed) {
        const parsedDismissed = JSON.parse(rawDismissed);
        if (Array.isArray(parsedDismissed)) {
          state.dismissedManualUrls = parsedDismissed.filter((u) => typeof u === "string");
        }
      }
    } catch {
      state.dismissedManualUrls = [];
    }

    const dismissedSet = new Set(state.dismissedManualUrls);
    const existingEmbedSet = new Set(userVideos.map((v) => v.embedUrl));
    const manualVideos = loadManualVideosFromHtml(dismissedSet, existingEmbedSet);

    state.videos = [...userVideos, ...manualVideos];

    try {
      const rawCats = localStorage.getItem(STORAGE_KEYS.CATEGORIES);
      if (rawCats) {
        const parsedCats = JSON.parse(rawCats);
        if (Array.isArray(parsedCats) && parsedCats.length > 0) {
          state.categories = dedupeCategories([...DEFAULT_CATEGORIES, ...parsedCats]);
        }
      }
    } catch {
      state.categories = [...DEFAULT_CATEGORIES];
    }

    // Ensure any categories referenced by videos exist in category list
    const videoCats = state.videos.map((v) => v.category).filter(Boolean);
    state.categories = dedupeCategories([...state.categories, ...videoCats]);
  }

  function saveState() {
    const userVideos = state.videos.filter((v) => !v.isManual);
    localStorage.setItem(STORAGE_KEYS.VIDEOS, JSON.stringify(userVideos));
    localStorage.setItem(STORAGE_KEYS.CATEGORIES, JSON.stringify(state.categories));
    localStorage.setItem(STORAGE_KEYS.DISMISSED_MANUAL, JSON.stringify(state.dismissedManualUrls));
  }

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

  function generateId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return `vid_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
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
    const usedCategories = new Set(state.videos.map((v) => v.category).filter(Boolean));
    const chips = ["All", ...state.categories.filter((c) => usedCategories.has(c) || c === state.activeCategory)];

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

    // Thumbnail area
    const thumbBtn = document.createElement("button");
    thumbBtn.type = "button";
    thumbBtn.className = "card-thumb-btn";
    thumbBtn.setAttribute("aria-label", `Play ${video.title}`);
    thumbBtn.addEventListener("click", () => openPlayerModal(video.id));

    const badge = createSourceBadge(video.source, "card-source-badge");
    thumbBtn.appendChild(badge);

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

    // Body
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

    const actions = document.createElement("div");
    actions.className = "card-actions";

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "card-action-btn";
    editBtn.textContent = "Edit";
    editBtn.addEventListener("click", () => openEditModal(video.id));

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "card-action-btn delete";
    delBtn.textContent = "Delete";
    delBtn.addEventListener("click", () => openDeleteModal(video.id));

    actions.append(editBtn, delBtn);
    footer.append(watchBtn, actions);
    body.appendChild(footer);

    card.append(thumbBtn, body);
    return card;
  }

  function renderGrid() {
    const filtered = getFilteredVideos();
    const total = state.videos.length;

    dom.videoCount.textContent =
      filtered.length === total
        ? `${total} ${total === 1 ? "video" : "videos"}`
        : `${filtered.length} of ${total}`;

    dom.videoGrid.innerHTML = "";

    if (filtered.length === 0) {
      dom.emptyState.classList.remove("hidden");
      if (total === 0) {
        dom.emptyTitle.textContent = "Your cinema hall is empty";
        dom.emptyMessage.textContent =
          "Add your first Google Drive or MEGA video link to start building your personal library.";
        dom.emptyAddBtn.classList.remove("hidden");
      } else {
        dom.emptyTitle.textContent = "No matching videos";
        dom.emptyMessage.textContent = "Try clearing your search or switching category/source filters.";
        dom.emptyAddBtn.classList.add("hidden");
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

  // ---------- Form Modal ----------

  function populateCategorySelect(selectedCategory = "Movies") {
    dom.videoCategory.innerHTML = "";
    const cats = dedupeCategories([...state.categories, selectedCategory]);
    state.categories = cats;

    for (const cat of cats) {
      const opt = document.createElement("option");
      opt.value = cat;
      opt.textContent = cat;
      dom.videoCategory.appendChild(opt);
    }

    const customOpt = document.createElement("option");
    customOpt.value = CUSTOM_CATEGORY_VALUE;
    customOpt.textContent = "+ Create custom category...";
    dom.videoCategory.appendChild(customOpt);

    if (cats.includes(selectedCategory)) {
      dom.videoCategory.value = selectedCategory;
    } else if (cats.length > 0) {
      dom.videoCategory.value = cats[0];
    }

    toggleCustomCategoryField();
  }

  function toggleCustomCategoryField() {
    const isCustom = dom.videoCategory.value === CUSTOM_CATEGORY_VALUE;
    dom.customCategoryGroup.classList.toggle("hidden", !isCustom);
    if (!isCustom) {
      clearFieldError(dom.customCategoryInput, dom.categoryError);
    }
  }

  function setFieldError(inputEl, errorEl, message) {
    inputEl.classList.add("input-invalid");
    errorEl.textContent = message;
    errorEl.classList.remove("hidden");
  }

  function clearFieldError(inputEl, errorEl) {
    inputEl.classList.remove("input-invalid");
    errorEl.textContent = "";
    errorEl.classList.add("hidden");
  }

  function clearAllFormErrors() {
    clearFieldError(dom.videoTitle, dom.titleError);
    clearFieldError(dom.videoLink, dom.linkError);
    clearFieldError(dom.customCategoryInput, dom.categoryError);
    clearFieldError(dom.videoThumbnail, dom.thumbnailError);
  }

  function updateLinkDetectionIndicator() {
    const val = dom.videoLink.value.trim();
    if (!val) {
      dom.detectedSourceBadge.className = "source-detect hidden";
      dom.detectedSourceBadge.textContent = "";
      return;
    }
    const parsed = parseVideoLink(val);
    if (parsed.valid) {
      dom.detectedSourceBadge.className = `source-detect ${parsed.source === "MEGA" ? "mega" : "drive"}`;
      dom.detectedSourceBadge.textContent = `Detected: ${parsed.source}`;
      clearFieldError(dom.videoLink, dom.linkError);
    } else {
      dom.detectedSourceBadge.className = "source-detect hidden";
      dom.detectedSourceBadge.textContent = "";
    }
  }

  function openAddModal() {
    clearAllFormErrors();
    dom.videoForm.reset();
    dom.videoId.value = "";
    dom.formModalTitle.textContent = "Add Video";
    dom.saveVideoBtn.textContent = "Save Video";
    const defaultCat = state.activeCategory !== "All" ? state.activeCategory : "Movies";
    populateCategorySelect(defaultCat);
    updateLinkDetectionIndicator();
    openModal(dom.formModal);
    dom.videoTitle.focus();
  }

  function openEditModal(id) {
    const video = state.videos.find((v) => v.id === id);
    if (!video) return;

    closePlayerModal();
    clearAllFormErrors();

    dom.videoId.value = video.id;
    dom.videoTitle.value = video.title;
    dom.videoLink.value = video.originalUrl || video.embedUrl;
    dom.videoThumbnail.value = video.thumbnailUrl || "";
    dom.videoNotes.value = video.notes || "";
    dom.customCategoryInput.value = "";

    populateCategorySelect(video.category || "Uncategorized");
    updateLinkDetectionIndicator();

    dom.formModalTitle.textContent = "Edit Video";
    dom.saveVideoBtn.textContent = "Update Video";
    openModal(dom.formModal);
    dom.videoTitle.focus();
  }

  function handleFormSubmit(event) {
    event.preventDefault();
    clearAllFormErrors();

    let hasError = false;

    const title = dom.videoTitle.value.trim();
    if (!title) {
      setFieldError(dom.videoTitle, dom.titleError, "Please enter a video title.");
      hasError = true;
    }

    const linkResult = parseVideoLink(dom.videoLink.value);
    if (!linkResult.valid) {
      setFieldError(dom.videoLink, dom.linkError, linkResult.error);
      hasError = true;
    }

    let category = dom.videoCategory.value;
    if (category === CUSTOM_CATEGORY_VALUE) {
      const customName = dom.customCategoryInput.value.trim();
      if (!customName) {
        setFieldError(dom.customCategoryInput, dom.categoryError, "Please enter a name for the new category.");
        hasError = true;
      } else {
        const existing = state.categories.find((c) => c.toLowerCase() === customName.toLowerCase());
        category = existing || customName;
        if (!existing) {
          state.categories = dedupeCategories([...state.categories, category]);
        }
      }
    }

    const thumbResult = parseThumbnailUrl(dom.videoThumbnail.value);
    if (!thumbResult.valid) {
      setFieldError(dom.videoThumbnail, dom.thumbnailError, thumbResult.error);
      hasError = true;
    }

    if (hasError) return;

    const notes = dom.videoNotes.value.trim();
    const editingId = dom.videoId.value;
    const now = new Date().toISOString();

    if (editingId) {
      const index = state.videos.findIndex((v) => v.id === editingId);
      if (index !== -1) {
        const prev = state.videos[index];
        if (prev.isManual && prev.manualKey && !state.dismissedManualUrls.includes(prev.manualKey)) {
          state.dismissedManualUrls.push(prev.manualKey);
        }
        state.videos[index] = {
          ...prev,
          id: prev.isManual ? generateId() : prev.id,
          isManual: false,
          title,
          source: linkResult.source,
          originalUrl: linkResult.normalizedUrl,
          embedUrl: linkResult.embedUrl,
          category: category || "Uncategorized",
          thumbnailUrl: thumbResult.url,
          notes,
          updatedAt: now,
        };
      }
      showToast("Video updated");
    } else {
      state.videos.unshift({
        id: generateId(),
        title,
        source: linkResult.source,
        originalUrl: linkResult.normalizedUrl,
        embedUrl: linkResult.embedUrl,
        category: category || "Uncategorized",
        thumbnailUrl: thumbResult.url,
        notes,
        createdAt: now,
        updatedAt: now,
      });
      showToast("Video added to library");
    }

    saveState();
    closeModal(dom.formModal);
    renderAll();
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

    state.activePlayerId = id;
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

    openModal(dom.playerModal);
  }

  function closePlayerModal() {
    state.activePlayerId = null;
    dom.playerStage.innerHTML = "";
    closeModal(dom.playerModal);
  }

  // ---------- Delete Modal ----------

  function openDeleteModal(id) {
    const video = state.videos.find((v) => v.id === id);
    if (!video) return;

    state.pendingDeleteId = id;
    dom.deleteVideoTitle.textContent = video.title;
    openModal(dom.deleteModal);
  }

  function confirmDelete() {
    if (!state.pendingDeleteId) return;
    const deletedId = state.pendingDeleteId;
    const target = state.videos.find((v) => v.id === deletedId);

    if (target && target.isManual && target.manualKey && !state.dismissedManualUrls.includes(target.manualKey)) {
      state.dismissedManualUrls.push(target.manualKey);
    }

    state.videos = state.videos.filter((v) => v.id !== deletedId);
    state.pendingDeleteId = null;

    if (state.activePlayerId === deletedId) {
      closePlayerModal();
    }

    if (
      state.activeCategory !== "All" &&
      !state.videos.some((v) => v.category === state.activeCategory)
    ) {
      state.activeCategory = "All";
    }

    saveState();
    closeModal(dom.deleteModal);
    renderAll();
    showToast("Video removed");
  }

  // ---------- Modal Helpers ----------

  function openModal(modalEl) {
    modalEl.classList.remove("hidden");
    document.body.style.overflow = "hidden";
  }

  function closeModal(modalEl) {
    modalEl.classList.add("hidden");
    const anyOpen = [dom.formModal, dom.playerModal, dom.deleteModal].some(
      (m) => !m.classList.contains("hidden")
    );
    if (!anyOpen) {
      document.body.style.overflow = "";
    }
  }

  // ---------- Export / Import ----------

  function handleExport() {
    const payload = {
      app: "କବିତା ସିନେମା ହଲ",
      version: 1,
      exportedAt: new Date().toISOString(),
      categories: state.categories,
      videos: state.videos,
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `kabita-cinema-library-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast("Library exported");
  }

  function handleImport(event) {
    const file = event.target.files && event.target.files[0];
    event.target.value = "";
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result || ""));
        const importedList = Array.isArray(data) ? data : data.videos;
        if (!Array.isArray(importedList)) {
          showToast("Invalid backup file format");
          return;
        }

        let addedCount = 0;
        const existingKeys = new Set(state.videos.map((v) => v.embedUrl));

        for (const item of importedList) {
          if (!item || typeof item.title !== "string") continue;
          const rawLink = item.originalUrl || item.embedUrl;
          const parsedLink = parseVideoLink(rawLink);
          if (!parsedLink.valid) continue;
          if (existingKeys.has(parsedLink.embedUrl)) continue;

          const parsedThumb = parseThumbnailUrl(item.thumbnailUrl || "");
          const category = String(item.category || "Uncategorized").trim() || "Uncategorized";

          state.videos.push({
            id: generateId(),
            title: item.title.trim().slice(0, 140),
            source: parsedLink.source,
            originalUrl: parsedLink.normalizedUrl,
            embedUrl: parsedLink.embedUrl,
            category,
            thumbnailUrl: parsedThumb.valid ? parsedThumb.url : "",
            notes: typeof item.notes === "string" ? item.notes.trim().slice(0, 400) : "",
            createdAt: item.createdAt || new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          });

          existingKeys.add(parsedLink.embedUrl);
          state.categories = dedupeCategories([...state.categories, category]);
          addedCount += 1;
        }

        if (Array.isArray(data.categories)) {
          state.categories = dedupeCategories([...state.categories, ...data.categories]);
        }

        saveState();
        renderAll();
        showToast(
          addedCount > 0
            ? `Imported ${addedCount} ${addedCount === 1 ? "video" : "videos"}`
            : "No new valid videos found to import"
        );
      } catch {
        showToast("Could not read JSON file");
      }
    };
    reader.readAsText(file);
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

  // ---------- Event Wiring ----------

  function bindEvents() {
    dom.addVideoBtn.addEventListener("click", openAddModal);
    dom.emptyAddBtn.addEventListener("click", openAddModal);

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

    dom.videoCategory.addEventListener("change", toggleCustomCategoryField);
    dom.videoLink.addEventListener("input", updateLinkDetectionIndicator);
    dom.videoTitle.addEventListener("input", () => clearFieldError(dom.videoTitle, dom.titleError));
    dom.customCategoryInput.addEventListener("input", () =>
      clearFieldError(dom.customCategoryInput, dom.categoryError)
    );
    dom.videoThumbnail.addEventListener("input", () =>
      clearFieldError(dom.videoThumbnail, dom.thumbnailError)
    );

    dom.videoForm.addEventListener("submit", handleFormSubmit);
    dom.confirmDeleteBtn.addEventListener("click", confirmDelete);

    dom.playerEditBtn.addEventListener("click", () => {
      if (state.activePlayerId) openEditModal(state.activePlayerId);
    });

    dom.playerDeleteBtn.addEventListener("click", () => {
      if (state.activePlayerId) openDeleteModal(state.activePlayerId);
    });

    dom.exportBtn.addEventListener("click", handleExport);
    dom.importInput.addEventListener("change", handleImport);

    // Close modal buttons & backdrop click
    document.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const modalId = btn.getAttribute("data-close-modal");
        if (modalId === "playerModal") {
          closePlayerModal();
        } else {
          const modalEl = document.getElementById(modalId);
          if (modalEl) closeModal(modalEl);
        }
      });
    });

    [dom.formModal, dom.playerModal, dom.deleteModal].forEach((backdrop) => {
      backdrop.addEventListener("click", (e) => {
        if (e.target !== backdrop) return;
        if (backdrop === dom.playerModal) {
          closePlayerModal();
        } else {
          closeModal(backdrop);
        }
      });
    });

    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (!dom.deleteModal.classList.contains("hidden")) {
        closeModal(dom.deleteModal);
      } else if (!dom.formModal.classList.contains("hidden")) {
        closeModal(dom.formModal);
      } else if (!dom.playerModal.classList.contains("hidden")) {
        closePlayerModal();
      }
    });
  }

  // ---------- Init ----------

  loadState();
  bindEvents();
  renderAll();
})();
