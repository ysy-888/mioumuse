const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const sku = "J6523-BEIGE";
const group = "J6523";
const product = { sku, type: "simple", status: 1, visibility: 1, qty: 5, inStock: true };
const parent = { type: "grouped", status: 1, visibility: 4, inStock: true };
const ctx = vm.createContext({
  scopedStorageKey: k => k,
  mgDuplicateSkus: new Set(), mgSalable: new Map([[sku, 5]]),
  mgGroups: new Map([[group, [sku]]]), mgChildGroup: new Map([[sku, group]]),
  catalog: new Map([[sku, product], [group, parent]]),
});
vm.runInContext(fs.readFileSync("js/magento-availability.js", "utf8") + "\nmgIndex = catalog;", ctx);
const available = () => ctx.mgAvailability(sku).available;
assert.equal(available(), null, "cached Qty cannot establish availability");
ctx.useMgAtsSnapshot({ ats_at: "2026-12-14", targets: [{ sku, packs: 0, units: -12, packSize: 6 }], salable: { [sku]: 0 } });
assert.equal(available(), false);
assert.equal(ctx.mgAvailability(group).available, false);
assert.equal(ctx.mgAtsComparison(product).state, "mismatch");
product.inStock = false;
assert.equal(ctx.mgAtsComparison(product).state, "match");
for (const salable of [-1, 0, 1, null]) {
  for (const status of [1, 2]) for (const inStock of [true, false]) for (const qty of [0, 5]) {
    Object.assign(product, { status, inStock, qty });
    ctx.recordMgSalable(sku, salable);
    const expected = status !== 1 || !inStock ? false : salable == null ? null : salable > 0;
    assert.equal(available(), expected, JSON.stringify({ salable, status, inStock, qty }));
  }
}
Object.assign(product, { status: 1, inStock: true });
ctx.recordMgSalable(sku, 1);
assert.equal(ctx.mgAvailability(group).available, true);
parent.inStock = false;
assert.equal(available(), false);
parent.inStock = true;
parent.status = 2;
assert.equal(available(), false);
console.log("Simple and grouped availability checks passed");

async function verifyImport() {
  const target = { sku, units: -12, packs: 0, packSize: 6 };
  let live = 0;
  const calls = [];
  const app = vm.createContext({
    setTimeout: fn => fn(), mgFreshSalable: new Set(), mgSalable: new Map(),
    async callMagento(action) {
      calls.push(action);
      if (action === "n41InventoryPlan") return { targets: [target], removed: [], skipped: { missingAts: 0, ambiguous: 0 } };
      if (action === "n41InventoryBatch") return { items: [{ sku, changed: false }], errors: [] };
      if (action === "n41RepairZero") {
        live = target.packs;
        return [{sku, packs:live, quantity:live+1}];
      }
      throw Error(action);
    },
    async saveMgAtsSnapshot() {},
    async checkMgIndexedAts() { app.mgFreshSalable.add(sku); app.mgSalable.set(sku, live); },
    loadMgIndex() {},
  });
  vm.runInContext(fs.readFileSync("js/ats-import.js", "utf8"), app);
  const sync = () => app.syncAtsToMagento("2026-12-14", [], { update() {} });
  assert.match(await sync(), /1 already matched/);
  live = 1;
  await assert.rejects(sync(), /Expected 0 salable packs/);
  assert.equal(calls.length, 4, "salable mismatch must never trigger an extra stock write");
  target.packs = 1;
  live = 0;
  assert.match(await sync(), /1 updated/);
  assert.equal(calls.at(-1), "n41RepairZero");
  assert.equal(app.mgSalable.get(sku), 1);
  console.log("ATS import verification passed");
}
verifyImport().catch(err => { console.error(err); process.exitCode = 1; });
