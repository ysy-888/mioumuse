// Private, workspace-scoped previews. Phones cannot open desktop folder handles.
async function mobileDigest(bytes) {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash).slice(0, 16), n => n.toString(16).padStart(2, "0")).join("");
}

function mobilePhotoKey(row) {
  return mobileDigest(new TextEncoder().encode(styleImageKey(row.styleNo, row.color)));
}

async function mobilePhotoIndex(shoot) {
  const workspace = await getWorkspaceId();
  if (!workspace) throw new Error("Sign in to load photos.");
  const folder = workspace + "/mobile-shoots/" + shoot.id;
  const bucket = requireClient().storage.from(FIT_PHOTO_BUCKET);
  const paths = new Map();
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await bucket.list(folder, { limit: 100, offset, sortBy: { column: "created_at", order: "desc" } });
    if (error) throw error;
    for (const file of data) {
      const key = file.name.split("-")[0];
      if (!paths.has(key)) paths.set(key, folder + "/" + file.name);
    }
    if (data.length < 100) break;
  }
  return { folder, bucket, paths };
}

async function mobilePreview(file) {
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Image conversion failed")), "image/jpeg", 0.82));
  } finally { bitmap.close(); }
}

document.getElementById("syncMobilePhotos").addEventListener("click", async event => {
  const shoot = getPhotoshootById(paneShootId);
  if (!shoot) return;
  const rows = [...shoot.styles, ...[...getShootSetOptions(shoot).values()].flat()];
  if (!confirm("Upload resized photo previews for " + getPhotoshootTitle(shoot) + " and its set options to private team storage? Everyone on the team can view them.")) return;
  const button = event.currentTarget;
  button.disabled = true;
  closeShootPaneMenu();
  let ready = 0, missing = 0, failed = 0;
  try {
    const { folder, bucket, paths } = await mobilePhotoIndex(shoot);
    for (const row of rows) {
      try {
        const model = getStyleImageEntries(row.styleNo, row.color)[0];
        const sample = sampleSetPhotoEntry(row.styleNo, row.color);
        if (!model && !sample) { missing++; continue; }
        const file = model ? await getStyleImageFile(model) : await getSamplePhotoFile(sample);
        const blob = await mobilePreview(file);
        const key = await mobilePhotoKey(row);
        const path = folder + "/" + key + "-" + await mobileDigest(await blob.arrayBuffer()) + ".jpg";
        const old = paths.get(key);
        if (old !== path) {
          const { error } = await bucket.upload(path, blob, { contentType: "image/jpeg" });
          if (error) throw error;
          paths.set(key, path);
          if (old) await bucket.remove([old]);
        }
        ready++;
      } catch (error) { console.warn("Mobile preview", error); failed++; }
    }
    showIndicator(ready + " previews ready · " + missing + " missing · " + failed + " failed" +
      (missing ? ". Check linked photo folders." : ""), failed || missing ? "error" : "success");
  } catch (error) { showIndicator(error.message, "error"); }
  finally { button.disabled = false; }
});

const mobileShoots = (() => {
  const root = document.getElementById("mobileShoots");
  const phone = matchMedia("(max-width: 760px), (max-height: 520px) and (pointer: coarse)");
  const samples = new Set();
  let active = false, screen = "home", id, status = "planned", printed = "all", sets = false;
  let index = 0, query = "", generation = 0, photos = new Map(), photoMessage = "";
  const el = (tag, cls, text = "") => Object.assign(document.createElement(tag), { className: cls, textContent: text });
  function button(text, fn, cls = "", selected) {
    const b = el("button", cls, text);
    b.type = "button";
    b.onclick = fn;
    if (selected !== undefined) b.setAttribute("aria-pressed", String(selected));
    return b;
  }
  function go(next, shootId) {
    screen = next;
    id = shootId;
    samples.clear();
    index = 0;
    query = "";
    printed = "all";
    sets = false;
    photos.clear();
    generation++;
    if (id) loadPhotos(getPhotoshootById(id), generation);
    render();
    root.scrollTop = 0;
  }
  async function loadPhotos(shoot, token) {
    photoMessage = "Loading photos…";
    try {
      const { paths } = await mobilePhotoIndex(shoot);
      const urls = await getFitPhotoUrls([...paths.values()]);
      if (token !== generation) return;
      photos = new Map([...paths].map(([key, path]) => [key, urls.get(path)]));
      photoMessage = "No preview yet. Use Sync mobile photos in the desktop shoot menu.";
    } catch {
      if (token !== generation) return;
      photoMessage = "Photos unavailable. Reopen the shoot to retry.";
    }
    render();
  }
  function render() {
    root.hidden = !active || !phone.matches;
    if (root.hidden) return;
    root.replaceChildren();
    const bar = el("header", "ms-bar");
    const logo = el("img", "ms-logo");
    logo.src = "logo.svg";
    logo.alt = "MIOU MUSE";
    if (screen === "home") {
      bar.append(logo, button("Sign out", signOut));
      const menu = button("Photoshoots", () => go("list"), "ms-link");
      menu.prepend(document.querySelector("#navTabPhotoshoots svg").cloneNode(true));
      root.append(bar, el("h1", "", "Menu"), menu);
      return;
    }
    bar.append(button(screen === "list" ? "‹  Menu" : "‹  Photoshoots", () => go(screen === "list" ? "home" : "list")), logo);
    root.append(bar);
    if (screen === "list") {
      root.append(el("h1", "", "Photoshoots"));
      const tabs = el("div", "ms-chips");
      for (const [key, label] of [["planned","Planned"],["complete","Complete"],["all","All"]]) {
        tabs.append(button(label, () => { status = key; render(); }, "", status === key));
      }
      root.append(tabs);
      const shoots = getAllPhotoshoots().filter(s => status === "all" || (status === "complete") === (s.status === "complete"))
        .sort((a,b) => (status === "planned" ? 1 : -1) * a.date.localeCompare(b.date));
      if (!shoots.length) root.append(el("p", "", "No shoots in this view."));
      for (const shoot of shoots) {
        const link = button("", () => go("card", shoot.id), "ms-link");
        const label = el("span", "", getPhotoshootTitle(shoot));
        label.append(el("small", "", [formatShootDateMd(shoot.date), shoot.model, shoot.styles.length + " styles"].filter(Boolean).join(" · ")));
        link.append(label);
        root.append(link);
      }
      return;
    }
    const shoot = getPhotoshootById(id);
    if (!shoot) return go("list");
    root.append(el("h2", "", getPhotoshootTitle(shoot)));
    const rows = getShootPaneBlocks(shoot, sets).flat(2);
    const chips = el("div", "ms-chips");
    const reset = () => { index = 0; render(); };
    for (const {key, label, count} of countSampleStatuses(rows)) {
      chips.append(button(label + " " + count, () => {
        if (samples.has(key)) samples.delete(key); else samples.add(key);
        reset();
      }, "", samples.has(key)));
    }
    const options = el("div", "ms-chips");
    for (const [key, label] of [["all","All"],["true","Printed"],["false","Unprinted"]]) {
      options.append(button(label, () => { printed = key; reset(); }, "", printed === key));
    }
    options.append(button("Sets", () => { sets = !sets; reset(); }, "", sets));
    const search = el("input", "ms-search");
    search.type = "search";
    search.placeholder = "Search style or color";
    search.setAttribute("aria-label", search.placeholder);
    search.value = query;
    const deck = el("section", "ms-deck");
    root.append(chips, options, search, deck);
    function draw() {
      const visible = rows.filter(s => (!samples.size || samples.has(findStyle(s.styleNo, s.color)?.sampleStatus ?? "")) &&
        (printed === "all" || (s.photocard === true) === (printed === "true")) &&
        (!query.trim() || shootStyleMatches(s, query.trim().toLowerCase())));
      deck.replaceChildren();
      if (!visible.length) {
        deck.append(el("p", "", "No matching styles."), button("Clear filters", () => go("card", id)));
        return;
      }
      index = Math.max(0, Math.min(index, visible.length - 1));
      const row = visible[index];
      const style = findStyle(row.styleNo, row.color);
      const card = el("article", "ms-card");
      const frame = el("div", "ms-frame", photoMessage);
      mobilePhotoKey(row).then(key => {
        const url = photos.get(key);
        if (!url || !frame.isConnected) return;
        const img = el("img", "");
        img.alt = row.styleNo + " " + row.color;
        img.draggable = false;
        img.onerror = () => { frame.textContent = "Preview expired. Reopen the shoot to refresh."; };
        img.src = url;
        frame.replaceChildren(img);
      });
      const name = el("div", "ms-line");
      name.append(el("strong", "", row.styleNo), el("span", "", row.color));
      const details = el("div", "ms-line");
      const sample = el("span", "");
      sample.innerHTML = needSampleStatusPillsHtml(style);
      details.append(style ? createAvailableWithIhd(style) : el("span", "", "—"), sample);
      const last = el("div", "ms-line");
      const check = el("input", "");
      check.type = "checkbox";
      check.checked = row.photocard === true;
      check.onchange = async () => {
        check.disabled = true;
        try { await setPhotoshootPhotocards(shoot.id, [row], check.checked); }
        catch (error) { showIndicator(error.message, "error"); }
        render();
      };
      const label = el("label", "", "Photocard");
      label.prepend(check);
      last.append(createShootTypePill(row.styleNo, row.color), label);
      card.append(frame, name, details, last);
      const nav = el("div", "ms-nav");
      const move = delta => { index += delta; draw(); };
      const prev = button("‹  Prev", () => move(-1)), next = button("Next  ›", () => move(1));
      prev.disabled = !index;
      next.disabled = index === visible.length - 1;
      const count = el("span", "", (index + 1) + " / " + visible.length);
      count.setAttribute("aria-live", "polite");
      nav.append(prev, count, next);
      deck.append(card, nav);
      let start;
      card.ontouchstart = e => { start = e.touches.length === 1 ? e.touches[0] : null; };
      card.ontouchcancel = () => { start = null; };
      card.ontouchend = e => {
        if (!start || e.touches.length) return;
        const dx = e.changedTouches[0].clientX - start.clientX;
        const dy = e.changedTouches[0].clientY - start.clientY;
        if (Math.abs(dx) > 44 && Math.abs(dx) > Math.abs(dy) * 1.4) move(dx < 0 ? 1 : -1);
      };
    }
    search.oninput = () => { query = search.value; index = 0; draw(); };
    draw();
  }
  phone.addEventListener("change", render);
  return {
    start() { active = true; go("home"); },
    stop() { active = false; go("home"); root.replaceChildren(); },
  };
})();
