import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import ts from "typescript";
const file=new URL("../components/block/delhiveryTrackingPane.tsx",import.meta.url);
const source=await readFile(file,"utf8");
const start=source.indexOf("function ShipmentActions(");
const end=source.indexOf("function TrackingTimeline(",start);
assert.ok(start>0&&end>start);
const code='import { LifeBuoy, Download, FileCheck2, ReceiptText } from "lucide-react";\n'+await readFile(new URL("../lib/utils.ts",import.meta.url),"utf8")+source.slice(start,end)+'\nexport { ShipmentActions };';
const compiled=ts.transpileModule(code,{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020},fileName:"actions.tsx"}).outputText;
const req=createRequire(new URL("../package.json",import.meta.url));
const mod={exports:{}};new Function("require","module","exports",compiled)(req,mod,mod.exports);
const React=req("react"),{renderToStaticMarkup}=req("react-dom/server");
const render=carrierDocumentsAvailable=>renderToStaticMarkup(React.createElement(mod.exports.ShipmentActions,{carrierDocumentsAvailable,onNotice(){},onInvoice(){},onPod(){},onLr(){},labelMenu:React.createElement("span",null,"Fixture label menu")}));
test("actual rendered Trackon action controls omit unverifiable LR/POD/label but retain invoice and support",()=>{const markup=render(false);assert.match(markup,/Trackon carrier documents are not enabled/);assert.match(markup,/Raise ticket/);assert.match(markup,/>Invoice</);assert.doesNotMatch(markup,/Download WayBill|>POD<|Fixture label menu/);});
test("actual Delhivery document controls are preserved",()=>{const markup=render(true);assert.match(markup,/Download WayBill/);assert.match(markup,/>POD</);assert.match(markup,/Fixture label menu/);assert.match(markup,/>Invoice</);});
test("Trackon refresh uses persisted shipment status and reports unavailable as stored history",()=>{assert.match(source,/trackon\s*\?\s*refreshedShipment\?\.status\s*\?\?\s*currentShipment\.status/);assert.match(source,/providerStatus !== "accepted"/);assert.match(source,/Showing stored tracking\. Live courier refresh was not confirmed/);assert.match(source,/carrierDocumentsAvailable=\{selected\.provider\.toLowerCase\(\) !== "trackon"\}/);});


const mapStart=source.indexOf("function mapShipment("), mapEnd=source.indexOf("const statusTone =",mapStart);
assert.ok(mapStart>0&&mapEnd>mapStart);
// Use the real mapping and status-label functions from the component. Stub
// unrelated presentation helpers so this test need not initialize Next auth.
const stubs=`
const normalizeStatus=s=>String(s??"booked").replace(/^./,c=>c.toUpperCase());
const clientShipmentIdentity=row=>({pss:row.pss_reference,order:"",lookup:[],display:row.pss_reference,displayLabel:"PSS reference"});
const addressName=()=>"",addressText=()=>"",parseBoxAwbs=()=>[],recordedWeightLabel=()=>"not recorded",positiveRecordedKg=()=>null,formatDimensions=()=>"not recorded";
const customerEventTitle=s=>String(s),customerEventDescription=(_s,d)=>String(d);
`;
const mapModule={exports:{}};
const metadataSource=await readFile(new URL("../lib/tracking-metadata.ts",import.meta.url),"utf8");
const mapCompiled=ts.transpileModule(metadataSource+stubs+source.slice(mapStart,mapEnd)+"\nexport {mapShipment,statusLabel};",{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020},fileName:"map.ts"}).outputText;
new Function("require","module","exports",mapCompiled)(req,mapModule,mapModule.exports);
const {mapShipment,statusLabel}=mapModule.exports;
test("actual Trackon map and status label use the stored AWB, not a stale LR or pickup ID",()=>{
 const base={id:"shipment",provider:"trackon",status:"booked",pss_reference:"PSS-FIXTURE",lr_number:"obsolete-lr",master_awb:"obsolete-master",pickup_reference:"obsolete-pickup"};
 const booked=mapShipment({...base,tracking_number:"00012345"});
 assert.equal(booked.reference,"00012345");assert.equal(booked.referenceLabel,"AWB");assert.equal(booked.events[0].description,"No courier tracking events are available yet.");assert.equal(statusLabel(booked),"Ready to Ship");
 const fallback=mapShipment({...base,provider_reference:"provider-awb"});
 assert.equal(fallback.reference,"provider-awb");assert.equal(fallback.referenceLabel,"AWB");
 const pending=mapShipment(base);assert.equal(pending.reference,"PSS-FIXTURE");assert.equal(pending.referenceLabel,"PSS reference");assert.match(pending.events[0].description,/awaiting courier confirmation/);assert.equal(statusLabel(pending),"Awaiting courier confirmation");
 const delhivery=mapShipment({...base,provider:"delhivery",tracking_number:"00012345"});assert.equal(delhivery.reference,"obsolete-lr");assert.equal(delhivery.referenceLabel,"LRN");
 const scans=mapShipment({...base,tracking_number:"00012345",tracking_events:[{status:"booked",source:"provider:delhivery",event_time:"2026-12-20T00:00:00Z",description:"unrelated event"},{status:"booked",source:"provider:trackon",event_time:"2026-12-20T00:00:00Z",description:"verified Trackon event"}]});
 assert.deepEqual(scans.events.map(e=>e.description),["verified Trackon event"]);
});
