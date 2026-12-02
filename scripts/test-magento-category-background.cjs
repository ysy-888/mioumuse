const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const notificationsSource=fs.readFileSync('js/notifications.js','utf8');
const source=fs.readFileSync('js/magento.js','utf8');
async function check({fail=false,missing=false}={}) {
 let release;const gate=new Promise(resolve=>release=resolve),calls=[];
 const ctx={
  localStorage:{getItem:()=>null,setItem:()=>{}},sessionStorage:{getItem:()=>null,setItem:()=>{}},
  document:{getElementById:()=>null},setTimeout:()=>0,clearTimeout:()=>{},
  confirm:()=>true,mgRequireUniqueSku:()=>true,
  setAppLoading:()=>{throw new Error('Must not block the app');},
  mgCatSelectedId:'tops',mgCatPicked:new Set(['S0','S1']),mgCatDetail:null,mgCatStyles:null,
  mgCategoryById:new Map([['tops',{name:'Tops',productCount:30}],['other',{name:'Other',productCount:99}]]),
  mgIndex:new Map(Array.from({length:30},(_,i)=>['S'+i,{categoryIds:['tops','other']} ])),
  renderMgCategoryDetail:()=>{},renderMgCategoriesTable:()=>{throw new Error('Must not redraw the page after navigation');},
  getCurrentAppView:()=> 'styles',mgSubview:'categories',
  callMagento:async(action,params)=>{
   calls.push({action,params});await gate;
   if(fail && calls.length===2)throw new Error('Connection lost');
   return {results:params.skus.slice(missing?1:0).map(sku=>({sku,ok:sku!=='S1',error:sku==='S1'?'Protected item':''}))};
  },
 };
 vm.createContext(ctx);vm.runInContext(notificationsSource,ctx);
 for(const name of ['mgBulkResults','removeMgCategoryProducts'])vm.runInContext(source.match(new RegExp('(async )?function '+name+'\\([\\s\\S]*?\\n\\}'))[0],ctx);
 const products=Array.from({length:30},(_,i)=>({sku:'S'+i}));
 const work=ctx.removeMgCategoryProducts(products);
 assert.equal(calls.length,1);assert.equal(calls[0].params.skus.length,25);
 assert.equal(vm.runInContext('notifications[0].status',ctx),'running');
 await ctx.removeMgCategoryProducts(products);assert.equal(calls.length,1,'duplicate click must not launch another removal');
 ctx.mgCatSelectedId='other';ctx.mgCatPicked=new Set(['S0']);
 release();await work;
 assert.equal(calls.length,2);
 assert.deepEqual([...ctx.mgCatPicked],['S0'],'navigation selection left untouched');
 assert.deepEqual(ctx.mgIndex.get('S1').categoryIds,['tops','other']);
 assert.deepEqual(ctx.mgIndex.get('S2').categoryIds,['other'],'successful first batch retained even after later failure');
 assert.equal(ctx.mgCategoryById.get('other').productCount,99);
 assert.equal(vm.runInContext('notifications.length',ctx),1,'one notification is updated, not duplicated');
 assert.equal(vm.runInContext('notifications[0].status',ctx),'failed');
 assert.match(vm.runInContext('notifications[0].msg',ctx),fail?/Connection lost/:missing?/No result returned/:/Protected item/);
 assert.equal(ctx.getBackgroundTask('mg-remove-category:tops'),null);
}
(async()=>{await check();await check({fail:true});await check({missing:true});console.log('Passed nonblocking category removal, navigation, duplicate clicks, batched progress, missing results and partial failures.');})().catch(e=>{console.error(e);process.exitCode=1});

async function checkProductBulk() {
 let release;const gate=new Promise(r=>release=r);let writes=0;
 const ctx={
  localStorage:{getItem:()=>null,setItem:()=>{}},sessionStorage:{getItem:()=>null,setItem:()=>{}},document:{getElementById:()=>null},setTimeout:()=>0,clearTimeout:()=>{},
  confirm:()=>true,mgRequireUniqueSku:()=>true,MG_BULK_LABELS:{enable:n=>`Enable ${n}?`},
  mgSelected:new Set(['1']),mgSelectionProducts:new Map([['1',{sku:'SKU'}],['2',{sku:'NEW'}]]),mgSelectedSkus:()=>['SKU'],
  mgIndex:new Map([['SKU',{status:2}]]),mgFacets:null,
  forgetMgSkuList:()=>{},renderMgAvailControls:()=>{},getCurrentAppView:()=> 'styles',mgSubview:'products',
  setAppLoading:()=>{throw new Error('Must not block');},loadMagentoProducts:()=>{throw new Error('Must not redraw another page');},
  callMagento:async(action)=>{if(action==='bulk'){writes++;await gate;return {results:[{sku:'SKU',ok:true}]};}return {};},
 };
 vm.createContext(ctx);vm.runInContext(notificationsSource,ctx);
 for(const name of ['mgBulkResults','runMgBulk'])vm.runInContext(source.match(new RegExp('(async )?function '+name+'\\([\\s\\S]*?\\n\\}'))[0],ctx);
 const work=ctx.runMgBulk('enable');
 assert.equal(vm.runInContext('notifications[0].status',ctx),'running');
 await ctx.runMgBulk('enable');assert.equal(writes,1);
 ctx.mgSelected.add('2');release();await work;
 assert.equal(ctx.mgSelected.has('2'),true,'new selections survive completion');
 assert.equal(ctx.mgSelected.has('1'),false);
 assert.equal(ctx.mgIndex.get('SKU').status,1);
 assert.equal(vm.runInContext('notifications[0].status',ctx),'complete');
 console.log('Passed nonblocking product bulk changes, duplicate clicks and independent selections.');
}
checkProductBulk().catch(e=>{console.error(e);process.exitCode=1});

async function checkDescendants(include, failChild=false) {
 const calls=[],prompts=[],finishes=[];
 const categories=[{id:'5',name:'Sale',productCount:1},{id:'6',parentId:'5',name:'Child',productCount:1},{id:'7',parentId:'6',name:'Deep',productCount:1},{id:'8',parentId:'9',name:'Other',productCount:1}];
 const ctx={mgCatSelectedId:'5',mgCategoryById:new Map(categories.map(c=>[c.id,c])),mgCatPicked:new Set(['SKU']),mgIndex:new Map([['SKU',{categoryIds:['5','6','7','8']}]]),mgCatDetail:null,mgCatStyles:null,
  confirm:msg=>{prompts.push(msg);return prompts.length===1?true:include;},getBackgroundTask:()=>null,mgRequireUniqueSku:()=>true,
  startBackgroundTask:()=>({update:()=>{},finish:r=>finishes.push(r)}),renderMgCategoryDetail:()=>{},getCurrentAppView:()=> 'styles',mgSubview:'categories',
  callMagento:async(action,args)=>{calls.push(args);return {results:args.skus.map(sku=>({sku,ok:!(failChild&&args.categoryId==='6'),error:'Protected'}))};}
 };
 vm.createContext(ctx);
 for(const name of ['mgBulkResults','removeMgCategoryProducts'])vm.runInContext(source.match(new RegExp('(async )?function '+name+'\\([\\s\\S]*?\\n\\}'))[0],ctx);
 await ctx.removeMgCategoryProducts([{sku:'SKU'}]);
 assert.equal(prompts.length,2);
 assert.deepEqual(calls.map(c=>c.categoryId),include?['5','6','7']:['5']);
 assert.deepEqual(ctx.mgIndex.get('SKU').categoryIds,include?(failChild?['6','8']:['8']):['6','7','8']);
 assert.equal(finishes[0].type,failChild?'error':'success');
 if(failChild)assert.match(finishes[0].msg,/SKU \(Child\): Protected/);
}
(async()=>{await checkDescendants(false);await checkDescendants(true);await checkDescendants(true,true);console.log('Passed optional descendants, deeper descendants, unrelated categories and child failures.');})().catch(e=>{console.error(e);process.exitCode=1});
