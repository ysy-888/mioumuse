const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const source = fs.readFileSync("js/purchase-orders.js", "utf8");
let shoots = [];
let entry = null;
const style = { styleNo: "MM1", color: "BLUE" };
const ctx = {
  arePhotosKnown: () => true,
  hasStyleImages: () => false,
  isNoShootStyle: () => false,
  poColorSkipsPhotos: () => false,
  getShootListEntry: () => entry,
  getAllPhotoshoots: () => shoots,
  styleKey: (no, color) => `${no.trim().toUpperCase()}|${color.trim().toUpperCase()}`,
  poColorKind: () => "new",
  PO_KIND_SHOOT_TYPE: { new: "new" },
  getPoMonthGroups: () => [{ colors: [style] }],
};
vm.createContext(ctx);
for (const name of ["suggestPoReason", "countPoUnshot"]) {
  vm.runInContext(source.match(new RegExp(`function ${name}\\([^]*?\\n\\}`))[0], ctx);
}
assert.equal(ctx.countPoUnshot().colors, 1);
for (const status of ["planned", "complete"]) {
  shoots = [{ status, styles: [{ styleNo: " mm1 ", color: "blue" }] }];
  for (entry of [null, { shotShootId: "shoot-1" }]) {
    assert.equal(ctx.suggestPoReason({}, style), "", `${status}: exclude even without a waiting entry`);
    assert.equal(ctx.countPoUnshot().colors, 0);
    assert.equal(ctx.countPoUnshot().styles, 0);
  }
}
shoots = [{ status: "complete", styles: [{ ...style, color: "RED" }] }];
entry = null;
assert.equal(ctx.countPoUnshot().colors, 1, "other colors still need photos");
entry = { shotShootId: "" };
assert.equal(ctx.countPoUnshot().colors, 0, "waiting entries remain excluded");
console.log("Passed PO suggestions and counts for planned/completed shoots, missing entries, and separate colors.");
