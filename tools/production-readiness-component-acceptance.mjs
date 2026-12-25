// Actual React hook, notification component and tracking route wrapper.
// All auth, network and carrier operations are synthetic.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import React from "react";
import Renderer, { act } from "react-test-renderer";
import ts from "typescript";
import * as searches from "../lib/master-search.ts";
import * as notificationHelpers from "../lib/client-notifications.ts";
const require=createRequire(import.meta.url);
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
globalThis.window={setTimeout,clearTimeout,dispatchEvent(){}};
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const flush=async(ms=5)=>act(async()=>{await delay(ms)});
const load=(file,mocks)=>{
  const compiled=ts.transpileModule(readFileSync(new URL(file,import.meta.url),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
  const mod={exports:{}};
  new Function("require","module","exports",compiled)(name=>name in mocks?mocks[name]:require(name),mod,mod.exports);
  return mod.exports;
};
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}};
let calls=[], handler;
const api={pssApi:async(url,opts={})=>{calls.push({url,opts});return handler(url,opts)},getPssErrorDetails:e=>({message:e.message})};
const useSearch=load("../hooks/use-client-master-search.ts",{"@/lib/pss-api":api,"@/lib/master-search":searches}).useClientMasterSearch;
let state;
function SearchHarness({open,query}){state=useSearch(open,query);return React.createElement("div",null,state.records.map(x=>x.title).join(",")+(state.error||""))}
let view;
const renderSearch=async(query,open=true)=>act(async()=>view.update(React.createElement(SearchHarness,{query,open})));
const old=deferred();
handler=async(url)=>{
  const q=new URL(url,"https://synthetic.invalid").searchParams.get("search");
  if(q==="older")return old.promise;
  if(q==="failure")throw Error("Synthetic error");
  return {data:[{id:"selected",lr_number:"LR-NEWER"}],pagination:{has_more:false}};
};
await act(async()=>{view=Renderer.create(React.createElement(SearchHarness,{query:"o",open:true}))});
await renderSearch("ol");await renderSearch("older");
assert.equal(calls.length,0);
await flush(330);
assert.equal(calls.length,1);assert.ok(state.loading);
const obsolete=calls[0].opts.signal;
await renderSearch("newer");await flush(330);
assert.equal(obsolete.aborted,true);
assert.equal(state.records[0].title,"LR-NEWER");
await act(async()=>old.resolve({data:[{id:"old",lr_number:"STALE-OLD"}],pagination:{has_more:false}}));
assert.equal(state.records[0].title,"LR-NEWER");
await renderSearch("failure");await flush(330);
assert.equal(state.error,"Synthetic error");assert.equal(state.records.length,0);
await renderSearch("failure",false);assert.equal(state.error,"");assert.equal(state.records.length,0);
await act(async()=>view.unmount());
console.log("Global search rendered hook: debounce, stale generation, cancellation, error/close passed");

let actor="A", authListener;
const auth={getSession:async()=>({data:{session:{user:{id:actor}}}}),onAuthStateChange:cb=>{authListener=cb;return{data:{subscription:{unsubscribe(){}}}}}};
const icons=new Proxy({},{get:(_t,k)=>k==="__esModule"?true:()=>null});
const Component=load("../components/block/notificationsAlerts.tsx",{
  "next/link":{__esModule:true,default:({children,...props})=>React.createElement("a",props,children)},
  "lucide-react":icons,"@/lib/utils":{cn:(...x)=>x.filter(Boolean).join(" ")},"@/lib/pss-api":api,
  "@/lib/date-format":{formatDateTime:x=>String(x)},"@/lib/client-notifications":notificationHelpers,
  "@/lib/supabase/client":{createClient:()=>({auth})},"@/components/ui/skeleton":{SkeletonTable:()=>null},
}).default;
const row=i=>({id:"N"+i,title:"Notice "+i,message:"Fixture",category:"System",is_read:![0,1,50].includes(i),action_href:"/dashboard"});
const page=(offset,total,rows)=>({data:rows,pagination:{limit:50,offset,next_offset:offset+rows.length,total,has_more:offset+rows.length<total}});
let failedOnce=false,retryKey=null;
calls=[];
handler=async(url,opts)=>{
  if(opts.method==="PATCH"){
    assert.equal(opts.expectedUserId,"A");
    const id=url.split("/").at(-1);
    if(id==="N1"&&!failedOnce){failedOnce=true;retryKey=opts.headers["Idempotency-Key"];throw Error("lost response")}
    if(id==="N1")assert.equal(opts.headers["Idempotency-Key"],retryKey);
    return {data:{id,is_read:true}};
  }
  if(actor==="B")return page(0,0,[]);
  return url.includes("offset=50")?page(50,51,[row(50)]):page(0,51,Array.from({length:50},(_,i)=>row(i)));
};
const text=node=>Array.isArray(node)?node.map(text).join(" "):typeof node==="string"?node:node?.children?text(node.children):"";
const findButton=label=>{const node=view.root.findAllByType("button").find(n=>text(n).includes(label));assert.ok(node, label);return node};
const click=async label=>{await act(async()=>findButton(label).props.onClick());await flush()};
const rendered=()=>text(view.toJSON()).replace(/\s+/g," ");
await act(async()=>{view=Renderer.create(React.createElement(Component))});await flush();
assert.match(rendered(),/50 of 51 notifications loaded/);
assert.doesNotMatch(rendered(),/Notice 50/);
await click("Mark loaded read");
assert.match(rendered(),/1 notification\(s\) marked read/);assert.match(rendered(),/1 notification\(s\) could not be confirmed/);
assert.equal(calls.filter(x=>x.opts.method==="PATCH").length,2);
await click("Mark loaded read");
assert.equal(calls.filter(x=>x.opts.method==="PATCH").length,3);
await click("Load more notifications");
assert.match(rendered(),/Notice 50/);
assert.match(rendered(),/51 of 51 notifications loaded/);
await act(async()=>{actor="B";authListener("SIGNED_IN",{user:{id:"B"}})});await flush();
assert.doesNotMatch(rendered(),/Notice 50|Notice 0/);
assert.match(rendered(),/0 of 0 notifications loaded/);
await act(async()=>view.unmount());
console.log("Notifications actual component: pagination, partial success, stable retry and actor isolation passed");

let route="old";const mounts=[],unmounts=[];
function Pane({initialShipmentId}){React.useEffect(()=>{mounts.push(initialShipmentId);return()=>{unmounts.push(initialShipmentId)}},[]);return React.createElement("div",null,initialShipmentId)}
const Tracking=load("../app/dashboard/shipmentTracking/page.tsx",{
  "next/navigation":{useSearchParams:()=>new URLSearchParams({id:route})},
  "@/components/block/delhiveryTrackingPane":{__esModule:true,default:Pane},
  "@/components/ui/skeleton":{SkeletonSplitPane:()=>null},
}).default;
await act(async()=>{view=Renderer.create(React.createElement(Tracking))});
route="older-known-id";await act(async()=>view.update(React.createElement(Tracking)));
assert.deepEqual(mounts,["old","older-known-id"]);assert.deepEqual(unmounts,["old"]);
assert.match(rendered(),/older-known-id/);
await act(async()=>view.unmount());
console.log("Tracking route actual wrapper: changing the same route's id remounts exact shipment passed");

// Actual tracking-pane behavior, not just the wrapper, with synthetic exact
// shipment reads and an inert provider tracking response.
let metadataRow;
const trackingRow = {
 id:"fixture-shipment",pss_reference:"PSS-FIXTURE",lr_number:"LR-SYNTHETIC-LONG-REFERENCE",provider:"delhivery",status:"in_transit",provider_sync_status:"synced",origin:"Noida",destination:"Dehradun",consignor:"Synthetic sender",consignee:"Synthetic recipient",total_weight_kg:20,created_at:"2026-12-24T00:00:00Z",updated_at:"2026-12-25T00:00:00Z",tracking_events:[{status:"in_transit",location:"Noida",description:"Synthetic",event_time:"2026-12-25T00:00:00Z"}]
};
const RealPane=load("../components/block/delhiveryTrackingPane.tsx",{
  "next/navigation":{useRouter:()=>({push(){}})},
  "lucide-react":icons,"@/lib/utils":{cn:(...x)=>x.filter(Boolean).join(" ")},
  "@/lib/date-format":{formatDate:x=>String(x).slice(0,10),formatDateTime:x=>String(x)},
  "@/lib/pss-api":{pssApi:async(url)=>url.endsWith("/documents")?{data:[]}:url.endsWith("/tracking")?{data:trackingRow.tracking_events,provider_status:"not_requested"}:{data:{...trackingRow,...metadataRow}},getPssErrorDetails:e=>({message:e.message}),pssApiFile:async()=>{throw Error("No files in fixture")}},
  "@/lib/recorded-shipment-weight":await import("../lib/recorded-shipment-weight.ts"),
  "@/lib/tracking-metadata":await import("../lib/tracking-metadata.ts"),
  "@/lib/shipment-identity":await import("../lib/shipment-identity.ts"),
  "@/lib/document-classification":await import("../lib/document-classification.ts"),
  "@/lib/merge-pdf":{mergeProviderPdfs:async()=>{throw Error("No artifact generation in fixture")}},
  "@/components/ui/skeleton":{SkeletonProvider:({children})=>children},
  "@/components/block/delhiveryLabelMenu":{DelhiveryLabelMenu:()=>null}
}).default;
for(const [fields,service,payment] of [[{},"Service type unknown","Payment unknown"],[{product_type:"B2B",payment_mode:"cod"},"B2B","COD"],[{shipment_type:"B2C",payment_mode:"Pre-Paid"},"B2C","Prepaid"],[{service_type:"surface",payment_mode:"unexpected"},"Service type unknown","Payment unknown"]]){
 metadataRow=fields;
 await act(async()=>{view=Renderer.create(React.createElement(RealPane,{initialShipmentId:"fixture-shipment"}))});
 await flush(30);
 assert.ok(rendered().includes(service));
 assert.ok(rendered().includes(payment));
 assert.ok(!rendered().includes("BTC"));
 const identifier=view.root.findAllByType("p").find(n=>n.props.title===trackingRow.lr_number);
 assert.ok(identifier);
 assert.match(identifier.props.className,/overflow-wrap:anywhere/);
 assert.doesNotMatch(identifier.props.className,/truncate/);
 await act(async()=>view.unmount());
}
console.log("Actual tracking pane: explicit service/payment/unknown and full identifiers passed 4/4");
