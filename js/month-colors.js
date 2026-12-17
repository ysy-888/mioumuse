// Shared by the app and standalone print documents.
const monthChipCss = (() => {
  const key = "mioumuse.monthColors.v1";
  const months = "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split(" ");
  const neutral = "#f1f3f5";
  const read = () => {
    try {
      const saved = JSON.parse(localStorage.getItem(key));
      return Object.fromEntries(months.filter(m => /^#[0-9a-f]{6}$/i.test(saved?.[m])).map(m => [m, saved[m]]));
    } catch { return {}; }
  };
  function ink(hex) {
    const [r, g, b] = hex.slice(1).match(/../g).map(pair => {
      const v = parseInt(pair, 16) / 255;
      return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
    });
    return .2126*r + .7152*g + .0722*b > .179 ? "#000" : "#fff";
  }
  const css = () => Object.entries(read()).map(([month, bg]) =>
    `.available-pill[data-month="${month}"] { background:${bg}; color:${ink(bg)}; box-shadow:none; print-color-adjust:exact; -webkit-print-color-adjust:exact; }
     .available-pill[data-month="${month}"].is-mismatch { box-shadow:0 0 0 2px #e6a128; }`
  ).join("\n");
  const sheet = document.createElement("style");
  document.head.append(sheet);
  const refresh = () => { sheet.textContent = css(); };
  refresh();
  window.addEventListener("storage", e => { if (!e.key || e.key === key) refresh(); });

  const dialog = document.getElementById("monthSettings");
  const grid = dialog.querySelector(".month-swatches");
  const warning = dialog.querySelector("[role=alert]");
  let draft;
  function render(colors) {
    draft = colors;
    grid.replaceChildren();
    months.forEach(month => {
      const label = document.createElement("label");
      const chip = document.createElement("span");
      chip.className = "available-pill";
      chip.textContent = month;
      const picker = document.createElement("input");
      picker.type = "color";
      picker.value = draft[month] || neutral;
      const preview = () => {
        chip.style.background = picker.value;
        chip.style.color = ink(picker.value);
      };
      preview();
      picker.oninput = () => { draft[month] = picker.value; preview(); };
      label.append(chip, picker);
      grid.append(label);
    });
  }
  document.getElementById("monthSettingsOpen").onclick = () => {
    warning.hidden = true;
    render(read());
    dialog.showModal();
  };
  dialog.querySelector("[data-reset]").onclick = () => render({});
  dialog.querySelector("[data-cancel]").onclick = () => dialog.close();
  dialog.querySelector("form").onsubmit = e => {
    e.preventDefault();
    try { localStorage.setItem(key, JSON.stringify(draft)); }
    catch { warning.hidden = false; return; }
    refresh();
    dialog.close();
  };
  return css;
})();
