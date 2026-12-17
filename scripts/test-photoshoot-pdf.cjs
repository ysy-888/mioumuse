const fs = require("node:fs"), vm = require("node:vm"), assert = require("node:assert/strict");
const rows = Array.from({length:8}, (_, i) => ({
  styleNo: "MMP" + (1745+i), color: i < 2 ? "FADE BLACK" : "LIGHT DENIM BLUE",
  sampleStatus: "TOP", availableDate: i < 3 ? "2027-01" : "2027-02",
  style: { ihd: i < 3 ? "2027-01-15" : "2027-02-10" }
}));
const image = "data:image/svg+xml;base64," + fs.readFileSync("logo.svg").toString("base64");
let html;
const ctx = {
  setTimeout(){}, APP_NAME:"MIOU MUSE", todayYmd:()=>"2026-12-17", showIndicator(){},
  getPhotoshootById:()=>({date:"2027-01-08",model:"Michelle"}), getPhotoshootTitle:()=>"Spring Collection",
  getPhotoshootTypeLabel:()=>"Studio", groupBySet:r=>[r],
  isSamplePhotoReadable:()=>true, getSamplePhotoEntries:()=>[], getSamplePhotoFile(){},
  styleImageKey:s=>s, styleSetKey:s=>s===rows[0].styleNo||s===rows[1].styleNo?"pair":"",
  styleFamilyKey:s=>s, findStyle:()=>null, canReadModelPhotos:()=>true,
  STYLE_COUNT_KINDS:["Styles","Outfits","Colors"].map(label=>({label,count:()=>label==="Outfits"?7:8})),
  countSampleStatuses:()=>["TOP","SHOW","PP","None"].map((label,i)=>({label,count:i?0:8})),
  getSampleStatusLabel:s=>s, ihdSortValue:s=>s.ihd, formatAvailableMonth:d=>d.endsWith("01")?"JAN":"FEB",
  monthChipCss:()=>'.available-pill[data-month="JAN"]{background:#d0eae6}',
  getLiveColorCount:()=>1, needSampleStatusPillsHtml:()=>"TOP", shootTypePillHtml:()=>"New",
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync("js/exports.js","utf8"),ctx);
ctx.getShootExportRows=()=>rows;
ctx.loadPhotocardImages=async()=>new Map(rows.slice(0,7).map(r=>[r.styleNo,image]));
ctx.loadReportThumbs=async()=>rows.map(()=>image);
ctx.printHtml=async page=>{ html=page; };
(async()=>{
  await ctx.exportShootPdf("1");
  assert.deepEqual([...html.matchAll(/class="meta-group-label">([^<]+)/g)].map(m=>m[1]),["Total","Sample"]);
  assert.match(html,/<dl class="shoot-details">.*Date<\/dt>.*Type<\/dt>.*Model<\/dt>.*Status<\/dt>.*<\/dl>/);
  assert.doesNotMatch(html, /<b>(Date|Type|Model|Status)<\/b>/);
  assert.equal((html.match(/class="sp-card has-photo"/g)||[]).length,7);
  assert.match(html,/sp-style">MMP1745<\/span><span class="sp-color">FADE BLACK/);
  assert.match(html,/data-month="JAN"/);
  assert.match(html,/ETA 01\/15\/27/);
  assert.match(html,/class="sp-cell sp-set"/);
  assert.match(html,/class="set-first"/);
  if(process.argv[2]) fs.writeFileSync(process.argv[2],html.replace("</body>",`<script>onload=()=> (${ctx.fitShootingReportPages})(document,{pageHeight:720,rowsPerPage:8})</script></body>`));
  console.log("Photoshoot PDF checks passed");
})().catch(e=>{console.error(e.message.slice(0,250),e.stack.split("\n").slice(-3));process.exitCode=1;});
