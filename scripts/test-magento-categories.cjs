const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = fs.readFileSync('js/magento.js', 'utf8');
const state = source.slice(source.indexOf('let mgCatProductSearch ='), source.indexOf('function createMgCategoryProductTable'));
const calls = [];
const filters = new Map();
const ctx = {
  getTableView:()=>null, readTablePageSize:()=>100,
  mgAvailability:sku=>({available:sku === "YES" ? true : sku === "NO" ? false : null}),
  MG_N41_QTY:{n41Inv:"invQty",n41Oh:"oh",n41Wip:"wip",n41Oo:"oo",n41Ats:"ats"},
  numOrNull:v=>v == null ? null : Number(v), mgProductStyles:p=>p.n41 ? [p.n41] : [],
  MG_TYPES: {simple:'Simple',grouped:'Grouped'}, MG_STATUS:{1:'Enabled',2:'Disabled'},
  MG_VISIBILITY:{1:'Not visible individually',4:'Catalog, Search'},
  columnFilterPasses: (table,col,key) => !filters.has(col) || filters.get(col).has(key),
  getMgCategoryPath:id=>'Category '+id,
  mgCatSelectedId:'5', mgCategoryById:new Map([['5',{name:'Tops',productCount:3}]]),
  mgCatPicked:new Set(['MM1','MM1-BLUE']), mgRequireUniqueSku:()=>true,
  mgIndex:new Map([['MM1',{categoryIds:['5','6']}],['MM1-BLUE',{categoryIds:['5']}]]),
  confirm:()=>true, setAppLoading:()=>{throw new Error('Must not block the app');},
  getBackgroundTask:()=>null,
  startBackgroundTask:()=>({update:()=>{},finish:()=>{}}),
  mgCatDetail:null,mgCatStyles:null,mgSubview:'categories',
  getCurrentAppView:()=> 'styles',renderMgCategoryDetail:()=>{},
  callMagento:async (action,args)=>{calls.push({action,args});return {results:args.skus.map(sku=>({sku,ok:sku==='MM1'}))};},
  loadMgCategoryDetail:async()=>{},renderMgCategoriesTable:()=>{},showIndicator:()=>{},
};
vm.createContext(ctx);vm.runInContext(state,ctx);
const products=[
 {sku:'MM1',name:'Top',type:'grouped',status:1,price:20,color:'',categoryIds:['5']},
 {sku:'MM1-BLUE',name:'Top Blue',type:'simple',status:1,price:9,color:'BLUE',categoryIds:['5']},
 {sku:'MM2-RED',name:'Red Top',type:'simple',status:2,price:100,color:'RED',categoryIds:['5']},
];
ctx.products=products;
vm.runInContext('mgCatProductSearch = "mm1 blue"',ctx);
assert.deepEqual(Array.from(ctx.visibleMgCategoryProducts(products),p=>p.sku),['MM1-BLUE']);
vm.runInContext('mgCatProductSearch = ""',ctx);
filters.set("type", new Set(["Grouped"]));
assert.deepEqual(Array.from(ctx.visibleMgCategoryProducts(products),p=>p.sku),['MM1']);
filters.delete("type");
vm.runInContext('mgCatProductSort={col:"price",dir:1}',ctx);
assert.deepEqual(Array.from(ctx.visibleMgCategoryProducts(products),p=>p.price),[9,20,100]);
filters.set("status",new Set(["Disabled"]));
assert.deepEqual(Array.from(ctx.visibleMgCategoryProducts(products),p=>p.sku),['MM2-RED']);
(async()=>{
 await ctx.removeMgCategoryProducts(products.slice(0,2));
 assert.equal(calls[0].args.op,'removeCategory');assert.equal(calls[0].args.categoryId,'5');
 assert.equal(calls[0].args.skus.length,2,'grouped and simple both removable');
 assert.deepEqual(ctx.mgIndex.get('MM1').categoryIds,['6']);
 assert.deepEqual(ctx.mgIndex.get('MM1-BLUE').categoryIds,['5'],'failed removal kept');
 assert.equal(ctx.mgCategoryById.get('5').productCount,2);
 assert.equal(ctx.mgCatPicked.has('MM1-BLUE'),true,'failed selection retained');
 console.log('Passed category Style/Color search, type/status filters, numeric sort, and grouped/simple removal with partial failure.');
})().catch(err=>{console.error(err);process.exitCode=1});

// Category paging must include later matches and ignore obsolete requests.
const pagingSource = source.slice(source.indexOf('async function loadMgCategoryProducts(id)'), source.indexOf('\n/**', source.indexOf('async function loadMgCategoryProducts(id)')));
async function checkPaging() {
  const first = {id:'5',page:0,products:[],total:0,loading:false,error:''};
  let resolvePage;
  const paging = {
    mgIndex:null, fillMgStockFromIndex:p=>p,
    mgCatDetail:first, MG_CAT_PAGE:100, MG_DEFAULT_SORT:{sort:'name',dir:'ASC'},
    renderMgCategoryDetail:()=>{}, applyMgGroups:p=>p, fillMgStyleImages:async()=>{},
    callMagento:async()=>new Promise(resolve=>{resolvePage=resolve;}),
  };
  vm.createContext(paging);vm.runInContext(pagingSource,paging);
  const pending=paging.loadMgCategoryProducts('5');
  const replacement={id:'5',page:0,products:[],total:0,error:''};
  paging.mgCatDetail=replacement;
  resolvePage({items:[{sku:'OLD'}],total:1});await pending;
  assert.equal(replacement.products.length,0,'same-category refresh rejects old response');
  let pages=0;
  paging.callMagento=async(action,args)=>{assert.equal(args.withStock,true);return {items:[{sku:`PAGE-${++pages}`,qty:99}],total:2};};
  await paging.loadMgCategoryProducts('5');
  // The next batch is scheduled without blocking the first render.
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(replacement.products.length,2);
  assert.equal(pages,2);
  assert.equal(replacement.products[0].qty,99,'category fetch includes stock without an index');
  console.log('Passed category automatic paging and stale-response protection.');
}
checkPaging().catch(err=>{console.error(err);process.exitCode=1});

// Render real stock quantities, including zero, while grouped products have no own stock.
const qtyContext = { EMPTY_DISPLAY: '—' };
vm.createContext(qtyContext);
vm.runInContext(source.match(/function formatMgQty\([^]*?\n\}/)[0], qtyContext);
assert.equal(qtyContext.formatMgQty({type:'simple',qty:0}),'0');
assert.equal(qtyContext.formatMgQty({type:'simple',qty:99}),'99');
assert.equal(qtyContext.formatMgQty({type:'simple',qty:null}),'—');
assert.equal(qtyContext.formatMgQty({type:'simple'}),'—');
assert.equal(qtyContext.formatMgQty({type:'grouped',qty:null}),'');

assert.equal(ctx.mgCategoryCellValue({type:'simple',n41:{ats:12}},'n41Ats'),12);
assert.equal(ctx.mgCategoryCellValue({type:'simple',n41:{oh:0}},'n41Oh'),0);
assert.equal(ctx.mgCategoryCellValue({type:'grouped',n41:{ats:12}},'n41Ats'),'');
filters.clear();
vm.runInContext('mgCatProductSort={col:"n41Ats",dir:1}',ctx);
assert.deepEqual(Array.from(ctx.visibleMgCategoryProducts([
 {sku:'HIGH',n41:{ats:100}}, {sku:'LOW',n41:{ats:9}}
]),p=>p.sku),['LOW','HIGH']);

assert.equal(ctx.mgCategoryShownColumns().some(([col])=>col==='sku'),false,'SKU hidden by default');
ctx.getTableView=()=>({order:['n41Ats','name','sku'],hidden:['name']});
assert.deepEqual(Array.from(ctx.mgCategoryShownColumns(),([col])=>col),['n41Ats','sku'],'saved visibility and order apply');
ctx.getTableView=()=>null;
const viewSource=fs.readFileSync('js/table-view.js','utf8');
const targetCtx={getCurrentAppView:()=> 'magento',mgSubview:'categories'};
vm.createContext(targetCtx);
vm.runInContext(viewSource.match(/function currentTableViewTarget\([^]*?\n\}/)[0],targetCtx);
assert.equal(targetCtx.currentTableViewTarget(),'mgCatProductsTable');

assert.equal(ctx.mgCategoryCellValue({sku:'YES',type:'simple'},'available'),'Available');
assert.equal(ctx.mgCategoryCellValue({sku:'NO',type:'simple'},'available'),'Not available');
assert.equal(ctx.mgCategoryCellValue({sku:'UNKNOWN',type:'simple'},'available'),'?');
assert.equal(ctx.mgCategoryCellValue({sku:'YES',type:'grouped'},'available'),'');

vm.runInContext(source.match(/function isMgAvailableSimple\([^]*?\n\}/)[0],ctx);
assert.equal(ctx.isMgAvailableSimple({sku:'YES',type:'simple',status:1}),true);
assert.equal(ctx.isMgAvailableSimple({sku:'NO',type:'simple',status:1}),false,'Enabled alone must not highlight');
assert.equal(ctx.isMgAvailableSimple({sku:'UNKNOWN',type:'simple',status:1}),false);
assert.equal(ctx.isMgAvailableSimple({sku:'YES',type:'grouped',status:1}),false);
console.log('Passed shared Products/Categories available Simple row highlight checks.');
