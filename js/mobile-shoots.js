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
  // Looking at one set (its pieces in one colour), from the card's SET chip: { key, back: styleKey }.
  let setView = null;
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
    setView = null;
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
    // Before the shoot: tick each style off as confirmed. After: photocard printed.
    const complete = shoot.status === "complete";
    const flag = shootCheckFlag(shoot); // js/photoshoots.js, as on the desktop shoot page
    const flagLabel = shootCheckLabel(shoot);
    const title = el("div", "ms-title");
    title.append(el("h2", "", getPhotoshootTitle(shoot)), button("☰  Styles", () => openList(), "ms-list-btn"));
    root.append(title);
    const rows = getShootPaneBlocks(shoot, sets).flat(2);
    let visible = [];
    const chips = el("div", "ms-chips");
    const reset = () => { index = 0; setView = null; render(); };
    for (const {key, label, count} of countSampleStatuses(rows)) {
      chips.append(button(label + " " + count, () => {
        if (samples.has(key)) samples.delete(key); else samples.add(key);
        reset();
      }, "", samples.has(key)));
    }
    const options = el("div", "ms-chips");
    const filterLabels = complete ? ["Printed", "Unprinted"] : ["Confirmed", "Unconfirmed"];
    for (const [key, label] of [["all","All"],["true",filterLabels[0]],["false",filterLabels[1]]]) {
      options.append(button(label, () => { printed = key; reset(); }, "", printed === key));
    }
    options.append(button("Sets", () => { sets = !sets; reset(); }, "", sets));
    const search = el("input", "ms-search");
    search.type = "search";
    search.placeholder = "Search style or color";
    search.setAttribute("aria-label", search.placeholder);
    search.value = query;
    const clear = button("✕", () => { search.value = ""; search.oninput(); }, "ms-search-clear");
    clear.setAttribute("aria-label", "Clear search");
    clear.hidden = !query;
    clear.onpointerdown = e => e.preventDefault(); // clearing doesn't open or close the keyboard
    const searchWrap = el("div", "ms-search-wrap");
    searchWrap.append(search, clear);
    const deck = el("section", "ms-deck");
    root.append(chips, options, searchWrap, deck);

    // A set's pieces in one colour: in the shoot, or set options for it.
    const setRows = key => getShootPaneBlocks(shoot, true).flat(2).filter(r => styleSetKey(r.styleNo, r.color) === key);
    const openSet = row => {
      const key = styleSetKey(row.styleNo, row.color);
      const pieces = setRows(key);
      setView = { key, back: styleKey(row.styleNo, row.color) };
      index = Math.max(0, pieces.findIndex(r => styleKey(r.styleNo, r.color) === setView.back));
      draw();
      root.scrollTop = 0;
    };
    const closeSet = () => {
      const back = setView?.back;
      setView = null;
      draw(); // works out the filtered list again
      const at = visible.findIndex(r => styleKey(r.styleNo, r.color) === back);
      if (at >= 0 && at !== index) { index = at; draw(); }
    };

    function draw() {
      visible = setView ? setRows(setView.key) : rows.filter(s => (!samples.size || samples.has(findStyle(s.styleNo, s.color)?.sampleStatus ?? "")) &&
        (printed === "all" || (s[flag] === true) === (printed === "true")) &&
        (!query.trim() || shootStyleMatches(s, query.trim().toLowerCase())));
      deck.replaceChildren();
      if (setView) {
        const bar = el("div", "ms-setbar");
        const what = el("span", "ms-setbar-text");
        const first = visible[0];
        what.append(el("span", "ms-set-chip", "SET"),
          el("span", "", visible.map(r => r.styleNo).join(" + ") + (first ? " · " + first.color : "")));
        bar.append(what, button("✕  Back", closeSet, "ms-setbar-back"));
        deck.append(bar);
      }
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
      const styleNoBox = el("span", "ms-style-no");
      styleNoBox.append(el("strong", "", row.styleNo));
      if (styleSetKey(row.styleNo, row.color)) {
        // In a set: the chip opens the set (or, in it already, goes back).
        const chip = button("SET", () => setView ? closeSet() : openSet(row), "ms-set-chip");
        chip.setAttribute("aria-label", setView ? "Back from the set" : "Show this set's pieces");
        chip.setAttribute("aria-pressed", String(!!setView));
        styleNoBox.append(chip);
      }
      name.append(styleNoBox, el("span", "", row.color));
      const details = el("div", "ms-line");
      const sample = el("span", "");
      sample.innerHTML = needSampleStatusPillsHtml(style);
      details.append(style ? createAvailableWithIhd(style) : el("span", "", "—"), sample);
      const last = el("div", "ms-line");
      const check = el("input", "");
      check.type = "checkbox";
      check.checked = row[flag] === true;
      const save = async (on, linger = 0) => {
        check.disabled = true;
        // linger: let the double-tap tick finish showing before the card redraws
        try { await Promise.all([setPhotoshootFlag(shoot.id, [row], flag, on), new Promise(r => setTimeout(r, linger))]); }
        catch (error) { showIndicator(error.message, "error"); }
        render();
      };
      check.onchange = () => save(check.checked);
      const label = el("label", "ms-check", flagLabel);
      label.prepend(check);
      last.append(createShootTypePill(row.styleNo, row.color), label);
      card.classList.toggle("is-checked", check.checked);
      card.append(frame, name, details, last);
      const nav = el("div", "ms-nav");
      const move = delta => { index += delta; draw(); };
      const prev = button("‹  Prev", () => move(-1)), next = button("Next  ›", () => move(1));
      prev.disabled = !index;
      next.disabled = index === visible.length - 1;
      const count = button((index + 1) + " / " + visible.length, () => openList(), "ms-count");
      count.setAttribute("aria-live", "polite");
      count.setAttribute("aria-label", "Style " + (index + 1) + " of " + visible.length + ". Open the style list");
      nav.append(prev, count, next);
      deck.append(card, nav);

      // A double tap on the picture or card ticks the box (it never unticks: use the box for that).
      let ticked = 0;
      const tick = () => {
        if (Date.now() - ticked < 600) return; // the phone's own dblclick after a touch double tap
        ticked = Date.now();
        const pop = el("span", "ms-pop", "✓");
        pop.setAttribute("aria-hidden", "true");
        pop.onanimationend = () => pop.remove();
        frame.append(pop);
        if (check.checked || check.disabled) return;
        check.checked = true;
        card.classList.add("is-checked");
        save(true, 650);
      };
      const onControl = target => target.closest("input, label, button, a");
      let start, lastTap = 0;
      card.ontouchstart = e => { start = e.touches.length === 1 ? e.touches[0] : null; };
      card.ontouchcancel = () => { start = null; };
      card.ontouchend = e => {
        if (!start || e.touches.length) return;
        const dx = e.changedTouches[0].clientX - start.clientX;
        const dy = e.changedTouches[0].clientY - start.clientY;
        if (Math.abs(dx) > 44 && Math.abs(dx) > Math.abs(dy) * 1.4) return move(dx < 0 ? 1 : -1);
        if (Math.abs(dx) > 12 || Math.abs(dy) > 12 || onControl(e.target)) return;
        if (e.timeStamp - lastTap < 350) {
          lastTap = 0;
          e.preventDefault(); // no click or zoom from the second tap
          tick();
        } else lastTap = e.timeStamp;
      };
      card.ondblclick = e => { if (!onControl(e.target)) tick(); }; // a mouse, or a phone that sends one
    }

    // The styles now showing, in a panel from the side: tap one to jump to it.
    function openList() {
      root.querySelector(".ms-drawer")?.remove();
      root.querySelector(".ms-shade")?.remove();
      const shade = el("div", "ms-shade");
      const panel = el("nav", "ms-drawer");
      panel.setAttribute("aria-label", "Styles");
      const close = () => {
        shade.classList.remove("is-open");
        panel.classList.remove("is-open");
        setTimeout(() => { shade.remove(); panel.remove(); }, 200);
      };
      const head = el("div", "ms-drawer-head");
      const done = visible.filter(r => r[flag] === true).length;
      head.append(el("strong", "", visible.length + " styles · " + done + " " + (complete ? "printed" : "confirmed")),
        button("✕", close, "ms-close"));
      head.lastChild.setAttribute("aria-label", "Close");
      const list = el("div", "ms-drawer-list");
      visible.forEach((r, i) => {
        const item = button("", () => { index = i; close(); draw(); }, "ms-drawer-item" + (i === index ? " is-current" : ""));
        if (i === index) item.setAttribute("aria-current", "true");
        const thumb = el("span", "ms-thumb");
        mobilePhotoKey(r).then(key => {
          const url = photos.get(key);
          if (!url) return;
          const img = el("img", "");
          img.alt = "";
          img.loading = "lazy";
          img.src = url;
          thumb.append(img);
        });
        const text = el("span", "ms-drawer-text");
        text.append(el("strong", "", r.styleNo), el("small", "", r.color));
        item.append(el("span", "ms-drawer-no", String(i + 1)), thumb, text);
        if (r[flag] === true) item.append(el("span", "ms-tick", "✓"));
        list.append(item);
      });
      if (!visible.length) list.append(el("p", "ms-drawer-empty", "No matching styles."));
      shade.onclick = close;
      panel.append(head, list);
      root.append(shade, panel);
      requestAnimationFrame(() => {
        shade.classList.add("is-open");
        panel.classList.add("is-open");
        list.querySelector(".is-current")?.scrollIntoView({ block: "center" });
      });
    }
    search.enterKeyHint = "search";
    search.oninput = () => { query = search.value; clear.hidden = !query; index = 0; setView = null; draw(); };
    // Tapping into a filled-in search selects it, so typing replaces it.
    search.onfocus = () => setTimeout(() => { if (document.activeElement === search && search.value) search.select(); });
    search.onmouseup = e => { if (search.value && search.selectionStart === 0 && search.selectionEnd === search.value.length) e.preventDefault(); };
    // Enter: run the search and put the keyboard away.
    search.onkeydown = e => {
      if (e.key !== "Enter" || e.isComposing) return;
      e.preventDefault();
      if (query !== search.value) search.oninput();
      search.blur();
    };
    draw();
  }
  phone.addEventListener("change", render);
  return {
    start() { active = true; go("home"); },
    stop() { active = false; go("home"); root.replaceChildren(); },
  };
})();
