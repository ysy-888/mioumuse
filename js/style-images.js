/**
 * Style photos, read from Z:\E-COMM PHOTOS\STYLES, under one folder per Style #.
 *
 * The app is a website, so it can't open \\server\folder by path. Instead,
 * Chrome and Edge let a page read a folder the user picks (the File System
 * Access API): pick it once and the app keeps a handle to it in this
 * browser. Nothing is uploaded — images are read from the folder on this
 * computer when they're shown, the same as opening the files.
 *
 * File names say what each photo is:
 *
 *   STYLE COLOR NUMBER.ext       D1898 WHITE.BROWN 4.jpg
 *
 * separated by spaces; a "/" in the colour is written "." (file names can't
 * hold "/"), so WHITE.BROWN is WHITE/BROWN. Colours can have spaces
 * ("2 TONE GREY"); the number is optional. Subfolders are searched too.
 * Photos tagged RESHOOT ("D2927 BLACK 1 - RESHOOT.jpg", "… (RESHOOT) 2.jpg")
 * replace a colour's original photos.
 * A number stuck to the colour (OATMEAL.BLUE1) or "_" for "/" still match
 * when that gives one of the style's colours.
 *
 * The list of file names is cached in the browser, so a later visit shows
 * photos straight away and re-checks the folder in the background.
 */

const STYLE_IMAGE_EXTENSIONS = ["jpg", "jpeg", "png", "webp", "gif"];
const STYLE_IMAGE_FOLDER = "STYLES";
const STYLE_IMAGE_LOCATION = "Z:\\E-COMM PHOTOS\\STYLES";
const STYLE_IMAGE_DB = "mioumuse-style-images";
const STYLE_THUMB_PX = 96;
/** Folders (any level, matched in upper case) that never hold style photos — raw shoots,
 *  editorial shoots, editorial edits (LIFE / EDITORIAL / FW26 tagged photos), styles not
 *  in the database, and duplicates moved aside. Not scanned. */
const STYLE_IMAGE_SKIP_FOLDERS = ["00 SHOOTS", "01 EDITORIAL SHOOTS", "EDITORIAL EDITS", "STYLE NOT IN DATABASE", "DUPLICATES"];

function isSkippedImageFolder(name) {
  return STYLE_IMAGE_SKIP_FOLDERS.includes(String(name).trim().toUpperCase());
}

const styleImageFolders = [
  { label: "Image Folder", rootKey: "root", indexKey: "index", pickerId: "style-images", structured: true },
  { label: "Second Model Photo Folder", rootKey: "secondRoot", indexKey: "secondIndex", pickerId: "style-images-second", structured: false },
].map(folder => ({
  ...folder, root: null, entries: null, scannedAt: "", state: "none", progress: 0,
}));
const styleImageFoldersSupported = typeof window.showDirectoryPicker === "function";
/** "STYLE|COLOR" → ordered photos with a folder slot and a path within it. */
let styleImageIndex = new Map();

// ── Name matching ────────────────────────────────────────────────────────────

/** Colours compare with "/" and "." as the same thing, case-insensitive. */
function normalizeImageColor(color) {
  return String(color ?? "").toUpperCase().replace(/\./g, "/").replace(/\s+/g, " ").trim();
}

function styleImageKey(styleNo, color) {
  return `${String(styleNo ?? "").trim().toUpperCase()}|${normalizeImageColor(color)}`;
}

/**
 * "D1898 WHITE.BROWN 4.jpg" → { style: "D1898", color: "WHITE/BROWN", num: 4 }.
 * The style is normally the first word; when the Styles database knows a
 * style with spaces in it, the longer match wins.
 */
function parseStyleImageName(fileName, styleFolder) {
  const m = /^(.*)\.([a-z0-9]+)$/i.exec(fileName);
  if (!m || !STYLE_IMAGE_EXTENSIONS.includes(m[2].toLowerCase())) return null;
  // A reshoot: "RESHOOT" anywhere in the name — "BLACK 1 - RESHOOT",
  // "BLACK 1- RESHOOT (3)", "BLACK (RESHOOT) 2", "BLACK 2 (RESHOOT)". The
  // tag comes out, and a copy number "(3)" after it orders the copies.
  let name = m[1];
  let reshoot = false;
  let copy = 0;
  if (/RESHOOT/i.test(name)) {
    reshoot = true;
    name = name.replace(/\(\s*RESHOOT\s*\)/gi, " ").replace(/-?\s*RESHOOT\b/gi, " ");
    const dup = /\(\s*(\d+)\s*\)\s*$/.exec(name);
    if (dup) {
      copy = Number(dup[1]);
      name = name.slice(0, dup.index);
    }
    name = name.replace(/\s-\s*$/, " ").replace(/\s+-(?=\s|$)/g, " ");
  }
  const tokens = name.trim().split(/\s+/);
  if (styleFolder) {
    const styleTokens = styleFolder.trim().split(/\s+/);
    const prefix = tokens.slice(0, styleTokens.length).join(" ").toUpperCase();
    if (prefix !== styleTokens.join(" ").toUpperCase()) return null;
    const colorTokens = tokens.slice(styleTokens.length);
    if (colorTokens.length === 0) return null;
    const num = colorTokens.length > 1 && /^\d+$/.test(colorTokens.at(-1)) ? Number(colorTokens.pop()) : 0;
    return {
      style: styleTokens.join(" "),
      color: colorTokens.join(" "),
      num,
      ...(reshoot ? { reshoot, copy } : {}),
    };
  }

  let num = 0;
  if (tokens.length >= 3 && /^\d+$/.test(tokens[tokens.length - 1])) num = Number(tokens.pop());
  if (tokens.length < 2) return null;

  let styleWords = 1;
  for (let k = Math.min(3, tokens.length - 1); k > 1; k--) {
    if (getStyleColors(tokens.slice(0, k).join(" ")).length) { styleWords = k; break; }
  }
  return {
    style: tokens.slice(0, styleWords).join(" "),
    color: tokens.slice(styleWords).join(" "),
    num,
    ...(reshoot ? { reshoot, copy } : {}),
  };
}

/**
 * Whether photos can be checked: the folder is read, or being re-read with
 * the last scan's list in hand (a network folder can take minutes).
 */
function arePhotosKnown() {
  const linked = styleImageFolders.filter(folder => folder.root);
  return linked.length > 0 && linked.every(folder =>
    folder.entries !== null && (folder.state === "ready" || folder.state === "scanning"));
}

function canReadModelPhotos() {
  return styleImageFolders.some(folder => folder.state === "ready" || folder.state === "scanning");
}

function modelPhotosNeedPermission() {
  return !canReadModelPhotos() && styleImageFolders.some(folder => folder.state === "needs-permission");
}

async function isLinkedModelPhotoFolder(handle) {
  const matches = await Promise.all(styleImageFolders.map(folder => folder.root && handle.isSameEntry(folder.root)));
  return matches.some(Boolean);
}

function hasStyleImages(styleNo, color) {
  return getStyleImageEntries(styleNo, color).length > 0;
}

/** Whether the model photo index is known and has no photos for this colour. */
function isMissingColorPhoto(styleNo, color) {
  return arePhotosKnown() && !hasStyleImages(styleNo, color);
}

function getStyleImageEntries(styleNo, color) {
  return styleImageIndex.get(styleImageKey(styleNo, color)) ?? [];
}

// ── Remembering the folder (IndexedDB) ───────────────────────────────────────
//
// Folder handles can only be kept in IndexedDB; localStorage can't hold them.

function openStyleImageDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(STYLE_IMAGE_DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore("kv");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet(key) {
  try {
    const db = await openStyleImageDb();
    return await new Promise((resolve, reject) => {
      const req = db.transaction("kv").objectStore("kv").get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return undefined;
  }
}

async function idbSet(key, value) {
  try {
    const db = await openStyleImageDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction("kv", "readwrite");
      if (value === undefined) tx.objectStore("kv").delete(key);
      else tx.objectStore("kv").put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    /* best effort — the folder just has to be picked again */
  }
}

// ── Scanning ─────────────────────────────────────────────────────────────────

function parseModelPhotoPath(path, structured) {
  const name = path.at(-1);
  const inStyleFolder = path.length > 1 ? parseStyleImageName(name, path[0]) : null;
  return inStyleFolder ?? (structured ? null : parseStyleImageName(name));
}

/** Walk a linked folder, listing image names without opening the files. */
async function scanStyleImageFolder(folder, task) {
  const entries = [];
  async function walk(dir, path) {
    for await (const [name, handle] of dir.entries()) {
      const entryPath = [...path, name];
      if (handle.kind === "directory") {
        if (!isSkippedImageFolder(name)) await walk(handle, entryPath);
      } else {
        folder.progress += 1;
        if (folder.progress % 250 === 0) {
          task?.update({ msg: `Scanning ${folder.root.name}: ${folder.progress.toLocaleString()} files checked` });
          renderStyleImageStatus();
        }
        if (parseModelPhotoPath(entryPath, folder.structured)) entries.push({ path: entryPath });
      }
    }
  }
  await walk(folder.root, []);
  return entries;
}

/**
 * A file's colour as the Styles database writes it, for names that bend
 * the rules: the number stuck on with no space ("OATMEAL.BLUE1" is
 * OATMEAL/BLUE, photo 1) or "_" for "/" ("COFFEE_WHITE"). Only used when it
 * turns the name into a colour the style really has, since some colours
 * contain "_" ("GREY_NY").
 */
function resolveImageColor(style, color, num) {
  const known = new Set(getStyleColors(style).map(s => normalizeImageColor(s.color)));
  if (!known.size || known.has(normalizeImageColor(color))) return { color, num };
  const glued = num ? null : /^(.*\D)(\d+)$/.exec(color);
  const tries = [
    { color: color.replace(/_/g, "/"), num },
    ...(glued ? [{ color: glued[1], num: Number(glued[2]) }, { color: glued[1].replace(/_/g, "/"), num: Number(glued[2]) }] : []),
  ];
  return tries.find(t => known.has(normalizeImageColor(t.color))) ?? { color, num };
}

/**
 * Style + colour → its photos. A colour with RESHOOT photos shows only
 * those: they replace the original shoot (thumbnail included).
 */
function buildStyleImageIndex(entries) {
  const index = new Map();
  entries.forEach(({ path, slot }) => {
    if (path.slice(0, -1).some(isSkippedImageFolder)) return;
    const parsed = parseModelPhotoPath(path, styleImageFolders[slot]?.structured ?? false);
    if (!parsed) return;
    const { color, num } = resolveImageColor(parsed.style, parsed.color, parsed.num);
    const key = styleImageKey(parsed.style, color);
    if (!index.has(key)) index.set(key, []);
    index.get(key).push({ num, path, slot, ...(parsed.reshoot ? { reshoot: true, copy: parsed.copy } : {}) });
  });
  index.forEach((list, key) => {
    const reshoots = list.filter(e => e.reshoot);
    const shown = reshoots.length ? reshoots : list;
    shown.sort((a, b) => a.num - b.num || (a.copy ?? 0) - (b.copy ?? 0) || a.slot - b.slot || a.path.join("/").localeCompare(b.path.join("/")));
    if (shown !== list) index.set(key, shown);
  });
  return index;
}

function refreshStyleImageIndex() {
  const entries = styleImageFolders.flatMap((folder, slot) =>
    folder.state === "needs-permission" ? [] : (folder.entries ?? []).map(entry => ({ path: entry.path, slot })));
  styleImageIndex = buildStyleImageIndex(entries);
  clearStyleThumbCache();
  renderStyleImageStatus();
  refreshStyleImageViews();
}

async function rescanStyleImages(folder) {
  if (!folder.root || folder.state === "scanning") return;
  const task = startBackgroundTask({
    key: folder.pickerId + "-scan", title: `Scanning ${folder.root.name}`, category: "inventory", toast: false,
  });
  folder.state = "scanning";
  folder.progress = 0;
  renderStyleImageStatus();
  try {
    folder.entries = await scanStyleImageFolder(folder, task);
    folder.scannedAt = new Date().toISOString();
    await idbSet(folder.indexKey, { entries: folder.entries, meta: { scannedAt: folder.scannedAt } });
    folder.state = "ready";
    task?.finish({ msg: `${folder.root.name}: ${folder.entries.length.toLocaleString()} model photos found` });
  } catch (err) {
    const permission = await folder.root.queryPermission({ mode: "read" }).catch(() => "denied");
    folder.state = permission === "granted" ? "ready" : "needs-permission";
    task?.finish({ msg: `Couldn't read ${folder.root.name}: ${err.message}`, type: "error", toast: true });
  }
  refreshStyleImageIndex();
}

// ── Linking ──────────────────────────────────────────────────────────────────

async function linkStyleImageFolder(folder) {
  let handle;
  try {
    handle = await window.showDirectoryPicker({ id: folder.pickerId, mode: "read" });
  } catch {
    return; // picker closed
  }
  if (folder.structured && handle.name.toUpperCase() !== STYLE_IMAGE_FOLDER) {
    showIndicator(`Select the model photo folder at ${STYLE_IMAGE_LOCATION}.`, "error");
    return;
  }
  if (await isLinkedModelPhotoFolder(handle)) {
    showIndicator("This model photo folder is already linked.", "error");
    return;
  }
  if (typeof samplePhotoRoot !== "undefined" && samplePhotoRoot && await handle.isSameEntry(samplePhotoRoot)) {
    showIndicator("Choose a separate folder for model photos.", "error");
    return;
  }
  folder.state = "updating";
  folder.root = handle;
  folder.entries = null;
  folder.scannedAt = "";
  await idbSet(folder.indexKey, undefined);
  await idbSet(folder.rootKey, handle);
  await rescanStyleImages(folder);
}

/** After a browser restart: ask for read access again (needs a click). */
async function reconnectStyleImageFolder(folder) {
  const result = await folder.root.requestPermission({ mode: "read" }).catch(() => "denied");
  if (result !== "granted") return;
  folder.state = "ready";
  refreshStyleImageIndex();
  await rescanStyleImages(folder);
}

async function unlinkStyleImageFolder(folder) {
  if (!confirm(`Stop showing model photos from "${folder.root.name}"?`)) return;
  folder.root = null;
  folder.entries = null;
  folder.scannedAt = "";
  folder.state = "updating";
  await idbSet(folder.rootKey, undefined);
  await idbSet(folder.indexKey, undefined);
  folder.state = "none";
  refreshStyleImageIndex();
}

/** On load: reuse each remembered folder and its cached file list. */
async function restoreStyleImageFolder() {
  if (!styleImageFoldersSupported) return;
  await Promise.all(styleImageFolders.map(async folder => {
    const root = await idbGet(folder.rootKey);
    if (!root || (folder.structured && root.name.toUpperCase() !== STYLE_IMAGE_FOLDER)) return;
    const cached = await idbGet(folder.indexKey);
    const permission = await root.queryPermission({ mode: "read" }).catch(() => "denied");
    folder.root = root;
    folder.entries = cached?.entries ?? null;
    folder.scannedAt = cached?.meta?.scannedAt ?? "";
    folder.state = permission === "granted" ? "ready" : "needs-permission";
  }));
  refreshStyleImageIndex();
  for (const folder of styleImageFolders) {
    if (folder.state === "ready") rescanStyleImages(folder);
  }
}

// ── Reading images ───────────────────────────────────────────────────────────

async function getStyleImageFile(entry) {
  let dir = styleImageFolders[entry.slot].root;
  for (const part of entry.path.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
  const fileHandle = await dir.getFileHandle(entry.path[entry.path.length - 1]);
  return fileHandle.getFile();
}

/** Small thumbnails, made once and kept in memory — photos can be large. */
const styleThumbCache = new Map();

function clearStyleThumbCache() {
  styleThumbCache.forEach(p => p.then(url => url && URL.revokeObjectURL(url)).catch(() => {}));
  styleThumbCache.clear();
}

function getStyleThumbUrl(styleNo, color) {
  const key = styleImageKey(styleNo, color);
  if (!styleThumbCache.has(key)) {
    styleThumbCache.set(key, (async () => {
      const [first] = getStyleImageEntries(styleNo, color);
      if (!first) return "";
      const file = await getStyleImageFile(first);
      const bitmap = await createImageBitmap(file, { resizeWidth: STYLE_THUMB_PX * 2, resizeQuality: "medium" });
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext("2d").drawImage(bitmap, 0, 0);
      bitmap.close();
      const blob = await new Promise(res => canvas.toBlob(res, "image/jpeg", 0.82));
      return blob ? URL.createObjectURL(blob) : "";
    })().catch(() => ""));
  }
  return styleThumbCache.get(key);
}

/**
 * A thumbnail element for a style + colour that fills itself in once it
 * scrolls into view — only what's on screen gets read from the server.
 */
const styleThumbObserver = typeof IntersectionObserver === "function"
  ? new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        styleThumbObserver.unobserve(entry.target);
        loadStyleThumbInto(entry.target);
      });
    }, { rootMargin: "200px" })
  : null;

async function loadStyleThumbInto(el) {
  const url = el.dataset.sample
    ? await getSampleThumbUrl(el.dataset.style, el.dataset.color)
    : await getStyleThumbUrl(el.dataset.style, el.dataset.color);
  if (!url || !el.isConnected) return;
  const img = document.createElement("img");
  img.src = url;
  img.alt = "";
  el.replaceChildren(img);
  el.classList.add("has-image");
}

/** Classes fillStyleThumb sets — cleared before it fills a box again. */
const STYLE_THUMB_STATE_CLASSES = ["is-empty", "is-missing", "is-sample", "is-sample-slot", "has-image", "is-dragover"];

/**
 * `sampleDrop`: the box takes a dragged-in sample photo while the style has
 * no model photos (tables, a shoot's styles) — js/sample-photos.js.
 */
function createStyleThumb(styleNo, color, extraClass = "") {
  const el = document.createElement("span");
  el.className = "style-thumb" + (extraClass ? ` ${extraClass}` : "");
  el.dataset.style = styleNo;
  el.dataset.color = color;
  if (!extraClass) el.dataset.sampleDrop = "";
  fillStyleThumb(el);
  return el;
}

/** Draw a photo box for its style: the first model photo, else the sample photo, else empty. */
function fillStyleThumb(el) {
  const { style: styleNo, color } = el.dataset;
  el.classList.remove(...STYLE_THUMB_STATE_CLASSES);
  el.replaceChildren();
  delete el.dataset.count;
  delete el.dataset.sample;
  el.removeAttribute("title");
  const count = getStyleImageEntries(styleNo, color).length;
  if (count && hasStyleImages(styleNo, color)) {
    if (count > 1) el.dataset.count = String(count);
  } else if (typeof hasSamplePhoto === "function" && hasSamplePhoto(styleNo, color)) {
    // No model photos yet: the sample stands in, marked as one.
    el.dataset.sample = "1";
    el.classList.add("is-sample");
    el.title = "Sample photo — no model photos yet" + ("sampleDrop" in el.dataset ? ". Drop an image here to replace it." : "");
  } else {
    el.classList.add("is-empty");
    // Only crossed out when the folder is linked — otherwise it's just unknown.
    if (arePhotosKnown()) el.classList.add("is-missing");
    if ("sampleDrop" in el.dataset && samplePhotoState !== "unsupported") {
      el.classList.add("is-sample-slot");
      el.title = "No photos yet — click to pick a sample photo, or drag one here";
    } else if (arePhotosKnown()) {
      el.title = "No photos";
    }
    return;
  }
  if (styleThumbObserver) styleThumbObserver.observe(el);
  else loadStyleThumbInto(el);
}

// ── Gallery ──────────────────────────────────────────────────────────────────

let galleryUrls = [];

async function openStyleGallery(styleNo, color) {
  const overlay = document.getElementById("styleGalleryOverlay");
  if (!overlay) return;
  const style = findStyle(styleNo, color);
  document.getElementById("styleGalleryTitle").textContent = `${styleNo} · ${color}`;
  document.getElementById("styleGallerySub").textContent =
    style ? [style.description, style.category, style.season, style.status].filter(Boolean).join(" · ") : "";

  const grid = document.getElementById("styleGalleryGrid");
  const entries = getStyleImageEntries(styleNo, color);
  closeStyleGalleryUrls();
  overlay.classList.add("open");

  if (modelPhotosNeedPermission()) {
    grid.replaceChildren(Object.assign(document.createElement("div"), { className: "style-gallery-empty", textContent: "Reconnect the image folder to see photos." }));
    return;
  }
  if (!entries.length && typeof hasSamplePhoto === "function" && hasSamplePhoto(styleNo, color)) {
    // No model photos yet: the sample photo, marked as one.
    const [sample] = getSamplePhotoEntries(styleNo, color);
    const fig = document.createElement("figure");
    fig.className = "style-gallery-item is-sample";
    const cap = document.createElement("figcaption");
    cap.textContent = `Sample photo · ${sample.path[sample.path.length - 1]}`;
    fig.appendChild(cap);
    grid.replaceChildren(fig);
    getSamplePhotoFile(sample).then(file => {
      const url = URL.createObjectURL(file);
      galleryUrls.push(url);
      const img = document.createElement("img");
      img.src = url;
      img.alt = cap.textContent;
      fig.prepend(img);
    }).catch(() => fig.classList.add("is-error"));
    return;
  }
  if (!entries.length) {
    grid.replaceChildren(Object.assign(document.createElement("div"), {
      className: "style-gallery-empty",
      textContent: styleImageFolders.some(folder => folder.root) ? `No photos named "${styleNo} ${color.replace(/\//g, ".")} …" in the linked folders.` : "Link the image folder to see photos.",
    }));
    return;
  }

  grid.replaceChildren(...entries.map(entry => {
    const fig = document.createElement("figure");
    fig.className = "style-gallery-item";
    const cap = document.createElement("figcaption");
    cap.textContent = entry.path[entry.path.length - 1];
    cap.title = [styleImageFolders[entry.slot].root.name, ...entry.path].join(" / ");
    fig.appendChild(cap);
    getStyleImageFile(entry).then(file => {
      const url = URL.createObjectURL(file);
      galleryUrls.push(url);
      const link = document.createElement("a");
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener";
      link.title = "Open full size";
      const img = document.createElement("img");
      img.src = url;
      img.alt = cap.textContent;
      link.appendChild(img);
      fig.prepend(link);
    }).catch(() => fig.classList.add("is-error"));
    return fig;
  }));
}

function closeStyleGalleryUrls() {
  galleryUrls.forEach(url => URL.revokeObjectURL(url));
  galleryUrls = [];
}

function closeStyleGallery() {
  document.getElementById("styleGalleryOverlay")?.classList.remove("open");
  closeStyleGalleryUrls();
}

// ── Status in the Styles toolbar ─────────────────────────────────────────────
//
// Just the state, as text — linking, reconnecting, rescanning and unlinking
// are in the header menu (see getStyleImageMenuState).

function renderStyleImageStatus() {
  const wrap = document.getElementById("styleImageStatus");
  if (!wrap) return;

  const text = (t, title = "", warn = false) => {
    const s = document.createElement("span");
    s.className = "style-image-text" + (warn ? " is-warning" : "");
    s.textContent = t;
    if (title) s.title = title;
    return s;
  };

  if (!styleImageFoldersSupported) {
    wrap.replaceChildren(text("Photos need Chrome or Edge", "This browser can't read folders."));
    return;
  }

  const statuses = styleImageFolders.flatMap(folder => {
    if (!folder.root) return [];
    const name = folder.root.name;
    if (folder.state === "needs-permission") {
      return text(`${name} disconnected`, `Choose Reconnect ${folder.label} in the menu (⋮).`, true);
    }
    if (folder.state === "scanning") return text(`Reading ${name}… ${folder.progress.toLocaleString()} files`);
    if (folder.entries === null) return text(`${name} could not be scanned`, `Choose Rescan ${folder.label} in the menu (⋮).`, true);
    const when = new Date(folder.scannedAt).toLocaleString();
    return text(`📁 ${name} · ${folder.entries.length.toLocaleString()} photos`, `Checked ${when}`);
  });
  wrap.replaceChildren(...(statuses.length ? statuses : [
    text("Model photo folder not linked", `Use Link Image Folder in the menu (⋮) and select ${STYLE_IMAGE_LOCATION}.`),
  ]));
}

function getStyleImageMenuState(slot) {
  const folder = styleImageFolders[slot];
  if (!styleImageFoldersSupported || ["scanning", "updating"].includes(folder.state)) return { label: "", canUnlink: false };
  if (!folder.root) return { label: `Link ${folder.label}`, canUnlink: false };
  const action = folder.state === "needs-permission" ? "Reconnect" : "Rescan";
  return { label: `${action} ${folder.label}`, canUnlink: true };
}

/** Redraw what shows photos — the Styles table, and banner style rows. */
function refreshStyleImageViews() {
  if (getCurrentAppView() === "styles" && typeof applyStyleFilters === "function") applyStyleFilters({ keepShown: true });
  if (getCurrentAppView() === "pos" && typeof renderPoView === "function") renderPoView();
  // Need to Shoot's and the shoots' types follow the photos (js/store.js getShootType).
  if (typeof isPhotoshootView === "function" && isPhotoshootView()) renderPhotoshootsView();
  if (typeof paneShootId !== "undefined" && paneShootId) {
    const shoot = getPhotoshootById(paneShootId);
    if (shoot) renderShootPane(shoot);
  }
  if (typeof refreshStylePane === "function") refreshStylePane();
  if (typeof refreshBannerViews === "function") refreshBannerViews();
  document.querySelectorAll("#bannerFormStyles .banner-style-row").forEach(row => {
    if (typeof updateBannerStyleMatch === "function") updateBannerStyleMatch(row);
  });
}

function initStyleImages() {
  document.getElementById("styleGalleryCloseBtn")?.addEventListener("click", closeStyleGallery);
  const overlay = document.getElementById("styleGalleryOverlay");
  overlay?.addEventListener("click", e => {
    if (e.target === overlay) closeStyleGallery();
  });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && overlay?.classList.contains("open")) closeStyleGallery();
  });
  // The menu click supplies the browser gesture needed to grant access.
  styleImageFolders.forEach((folder, slot) => {
    const menuId = slot === 0 ? "headerMenuStyleFolder" : "headerMenuSecondStyleFolder";
    document.getElementById(menuId)?.addEventListener("click", () => {
      closeHeaderMenu();
      if (!folder.root) linkStyleImageFolder(folder);
      else if (folder.state === "needs-permission") reconnectStyleImageFolder(folder);
      else rescanStyleImages(folder);
    });
    document.getElementById(menuId + "Unlink")?.addEventListener("click", () => {
      closeHeaderMenu();
      unlinkStyleImageFolder(folder);
    });
  });
  renderStyleImageStatus();
  // The folder itself is restored after sign-in (main.js) — matching names
  // uses the Styles database, which has to be loaded first.
}
