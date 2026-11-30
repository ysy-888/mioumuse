const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const notifications=fs.readFileSync('js/notifications.js','utf8');
function context(extra={}) {
 const ctx={localStorage:{getItem:()=>null,setItem:()=>{}},sessionStorage:{getItem:()=>null,setItem:()=>{}},document:{getElementById:()=>null},setTimeout:()=>0,clearTimeout:()=>{},...extra};
 vm.createContext(ctx);vm.runInContext(notifications,ctx);
 ctx.status=()=>vm.runInContext('notifications[0].status',ctx);
 return ctx;
}
function add(ctx,path,name){vm.runInContext(fs.readFileSync(path,'utf8').match(new RegExp('(async )?function '+name+'\\([\\s\\S]*?\\n\\}'))[0],ctx);}
async function stock(fail) {
 let release;const gate=new Promise(r=>release=r);
 const ctx=context({mgCatalogSalableRun:0,mgIndex:new Map([['A',{type:'simple'}],['B',{type:'simple'}]]),mgDuplicateSkus:new Set(),MG_SALABLE_BATCH:1,MG_SALABLE_CALLS:2,mgSalable:new Map(),mgAvailFilter:'',MG_SALABLE_CACHE_KEY:'stock',warnMgSalable:()=>{},refreshMgAvailability:()=>{},forgetMgSkuList:()=>{},hasMgClientFilter:()=>false,
 callMagento:async(_,p)=>{await gate;if(fail)throw new Error('Stock offline');return {quantities:Object.fromEntries(p.skus.map(s=>[s,10]))};}});
 add(ctx,'js/magento-availability.js','loadMgCatalogSalable');
 const work=ctx.loadMgCatalogSalable();assert.equal(ctx.status(),'running');release();await work;
 assert.equal(ctx.status(),fail?'failed':'complete');
 if(!fail)assert.equal(ctx.mgSalable.get('A'),10);
}
async function mailchimp(fail) {
 let release;const gate=new Promise(r=>release=r);
 const ctx=context({mcCampaigns:new Map(),getAllTaskLinks:()=>new Map(),autoCompleteSentTasks:async()=>0,refreshTaskViews:()=>{},
 callMailchimp:async()=>{await gate;if(fail)throw new Error('Mailchimp offline');return {accountName:'Sample'};}});
 vm.runInContext('let mcConnected=false,mcError="",mcAccountName="",mcLastSync=0;',ctx);
 add(ctx,'js/mailchimp.js','runMailchimpSync');const work=ctx.runMailchimpSync();assert.equal(ctx.status(),'running');release();await work;assert.equal(ctx.status(),fail?'failed':'complete');
}
async function scan(fail) {
 let release;const gate=new Promise(r=>release=r);
 const ctx=context({styleImageRoot:{name:'Model photos',queryPermission:async()=> 'granted'},renderStyleImageStatus:()=>{},
 scanStyleImageFolder:async()=>{await gate;if(fail)throw new Error('Folder disconnected');return [{path:['photo.jpg']}];},buildStyleImageIndex:entries=>entries,idbSet:async()=>{},clearStyleThumbCache:()=>{},refreshStyleImageViews:()=>{}});
 vm.runInContext('let styleImageState="ready",styleImageScanProgress=0,styleImageIndex,styleImageMeta;',ctx);
 add(ctx,'js/style-images.js','rescanStyleImages');const work=ctx.rescanStyleImages();assert.equal(ctx.status(),'running');release();await work;assert.equal(ctx.status(),fail?'failed':'complete');
}
async function sample(fail) {
 let release;const gate=new Promise(r=>release=r);
 const ctx=context({samplePhotoRoot:{name:'Samples',queryPermission:async()=> 'granted'},samplePhotoFiles:[],samplePhotoState:'ready',sampleBrowser:null,
 scanSamplePhotoFolder:async()=>{await gate;if(fail)throw new Error('Sample folder offline');return [['sample.jpg']];},
 setSamplePhotoFiles:files=>ctx.samplePhotoFiles=files,idbSet:async()=>{},clearSampleThumbCache:()=>{},refreshSamplePhotoViews:()=>{}});
 add(ctx,'js/sample-photos.js','rescanSamplePhotos');const work=ctx.rescanSamplePhotos();assert.equal(ctx.status(),'running');release();await work;assert.equal(ctx.status(),fail?'failed':'complete');
}
(async()=>{for(const fail of [false,true]){await stock(fail);await mailchimp(fail);await scan(fail);await sample(fail);}console.log('Passed live running and terminal notifications for stock checks, Mailchimp sync, model/sample photo scans, including failures.');})().catch(e=>{console.error(e);process.exitCode=1});
