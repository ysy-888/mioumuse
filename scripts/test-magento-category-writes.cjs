const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync('supabase/functions/magento/index.ts','utf8');
const bulk=source.slice(source.indexOf('  async bulk({ skus, op, categoryId }) {'),source.indexOf('\n  /** One category',source.indexOf('  async bulk({ skus, op, categoryId }) {'))).trim().replace(/,$/,'').replace('const list: string[]','const list').replace('(sku: string)','(sku)');
class UserError extends Error {}
async function check(op, absent=false) {
 let active=0,max=0;
 const ctx={UserError,encodeURIComponent,mg:async()=>{active++;max=Math.max(max,active);await new Promise(r=>setImmediate(r));active--;if(absent)throw new UserError("The category doesn't contain the specified product.");}};
 ctx.eachLimited=async(list,limit,run)=>{let index=0;const results=[];await Promise.all(Array.from({length:Math.min(limit,list.length)},async()=>{while(index<list.length)results.push(await run(list[index++]));}));return results;};
 vm.createContext(ctx);vm.runInContext('globalThis.bulk=({'+bulk+'}).bulk',ctx);
 const result=await ctx.bulk({skus:['A','B','C'],op,categoryId:'5'});
 assert.equal(max,op==='enable'?3:1);
 assert.equal(result.results.every(r=>r.ok),true);
}
(async()=>{await check('removeCategory');await check('addCategory');await check('enable');await check('removeCategory',true);console.log('Passed sequential category writes, concurrent status writes and idempotent absent-assignment handling.');})().catch(e=>{console.error(e);process.exitCode=1});
