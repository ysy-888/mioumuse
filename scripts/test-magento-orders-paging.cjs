const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const products=fs.readFileSync('js/magento.js','utf8'),sales=fs.readFileSync('js/magento-sales.js','utf8'),n41=fs.readFileSync('js/magento-n41.js','utf8');
function extract(source,name){return source.match(new RegExp('(async )?function '+name+'\\([\\s\\S]*?\\n\\}'))[0];}
function element(){return {children:[],events:{},appendChild(el){this.children.push(el);},replaceChildren(...els){this.children=els;},setAttribute(){},addEventListener(name,fn){this.events[name]=fn;}};}
const pager=element(),changes=[];
const ctx={mgSubview:'orders',mgPage:{total:6117},mgQuery:{page:1,pageSize:50},MG_PAGE_SIZES:[50,100],
  MG_SALES:{orders:{page:{total:726},query:{page:1,pageSize:50},noun:['order','orders'],loading:false}},
  document:{getElementById:()=>pager,createElement:element},Option:function(label,value){return {label,value};},
  isMgSalesView:()=>['orders','customers'].includes(ctx.mgSubview),setMgSalesQuery:(kind,change)=>{changes.push({kind,...change});Object.assign(ctx.MG_SALES[kind].query,change);},
};
vm.createContext(ctx);
vm.runInContext(extract(sales,'renderMgSalesPager'),ctx);vm.runInContext(extract(products,'renderMgPager'),ctx);
ctx.renderMgSalesPager('orders');const orderControls=pager.children;ctx.renderMgPager();assert.equal(pager.children,orderControls);assert.equal(pager.children[0].textContent,'1–50 of 726');
pager.children.find(e=>e.textContent==='Next ›').events.click();assert.deepEqual(changes[0],{kind:'orders',page:2});
ctx.renderMgSalesPager('orders');ctx.renderMgPager();assert.equal(pager.children[0].textContent,'51–100 of 726');assert.equal(pager.children.find(e=>e.textContent==='Next ›').disabled,false);
ctx.mgSubview='events';const prior=pager.children;ctx.renderMgPager();assert.equal(pager.children,prior,'products must never overwrite another subview footer');

let indexCalls=0,detailCalls=0;
const all=Array.from({length:126},(_,i)=>({id:i+1,number:String(i+1).padStart(8,'0'),status:'processing'}));
const filtered={MG_SALES:{orders:{query:{page:1,pageSize:20,n41Status:['closed'],flagged:false,search:'',from:'',status:null}}},
  mgSalesParams:()=>({...filtered.MG_SALES.orders.query}),
  callMagento:async(action,params)=>{if(action==='orderIndex'){indexCalls++;return {items:params.n41MatchKeys?.length?all.filter(o=>params.n41MatchKeys.includes(String(Number(o.number)))):all};}assert.equal(action,'orders');detailCalls++;return {items:all.filter(o=>params.numbers.includes(o.number)).reverse()};},
};
vm.createContext(filtered);vm.runInContext(n41,filtered);
vm.runInContext(`mgN41=new Map(Array.from({length:100},(_,i)=>[String(i+1),{status:i%2?'Open':'Closed'}]));`,filtered);
(async()=>{
  let result=await filtered.loadMgN41StatusPage(1,20);assert.equal(result.total,50);assert.equal(result.items.length,20);assert.equal(result.items[0].number,'00000001');
  result=await filtered.loadMgN41StatusPage(2,20);assert.equal(result.items[0].number,'00000041');assert.equal(result.total,50);
  result=await filtered.loadMgN41StatusPage(3,20);assert.equal(result.items.length,10);assert.equal(indexCalls,1,'paging must reuse the matching index');
  filtered.MG_SALES.orders.query.n41Status=['unknown'];result=await filtered.loadMgN41StatusPage(1,20);assert.equal(result.total,26);assert.equal(result.items[0].number,'00000101');
  filtered.MG_SALES.orders.query.flagged=true;result=await filtered.loadMgN41StatusPage(1,20);assert.equal(result.total,0);
  filtered.MG_SALES.orders.query.n41Status=[];const before=detailCalls;result=await filtered.loadMgN41StatusPage(1,20);assert.equal(result.total,0);assert.equal(detailCalls,before);
  filtered.invalidateMgN41OrderIndex();filtered.MG_SALES.orders.query.n41Status=['closed'];await filtered.loadMgN41StatusPage(1,20);assert.equal(indexCalls,2);
  assert.ok(filtered.mgN41StatusFilterOptions().some(o=>o.key==='unknown'));
  vm.runInContext("mgN41.get('99').soNo='142629';mgN41.get('67').soNo='138779, 142950';",filtered);
  assert.deepEqual(Array.from(filtered.mgN41SearchOrderKeys('SO #142629')),['99']);
  assert.deepEqual(Array.from(filtered.mgN41SearchOrderKeys('142950')),['67']);
  Object.assign(filtered.MG_SALES.orders.query,{search:'142629',n41Status:null,flagged:false});
  assert.equal(filtered.mgOrdersUseN41Query(),true);
  result=await filtered.loadMgN41StatusPage(1,20);assert.equal(result.total,1);assert.equal(result.items[0].number,'00000099');
  filtered.MG_SALES.orders.query.n41Status=['open'];result=await filtered.loadMgN41StatusPage(1,20);assert.equal(result.total,0);
  Object.assign(filtered.MG_SALES.orders.query,{search:'does not match an SO',n41Status:null});assert.equal(filtered.mgOrdersUseN41Query(),false);
  console.log('Passed pager ownership, cross-page filters and N41 SO search (including consolidated references and filter intersection).');
})().catch(e=>{console.error(e);process.exitCode=1;});
