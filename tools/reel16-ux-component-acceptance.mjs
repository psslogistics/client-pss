
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import React from "react";
import Renderer,{act} from "react-test-renderer";
import ts from "typescript";
import * as warehouse from "../lib/booking-warehouse.ts";
const require=createRequire(import.meta.url);
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
let timers=0, clear=0, close=0;
globalThis.window={location:{search:""},setTimeout:()=>++timers,clearTimeout:()=>{clear++}};
const noop=()=>null;
function load(file,mocks={}){
 const js=ts.transpileModule(readFileSync(new URL(file,import.meta.url),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
 const mod={exports:{}};
 new Function("require","module","exports",js)(name=>name in mocks?mocks[name]:require(name),mod,mod.exports);
 return mod.exports.default;
}
const icons=Object.fromEntries(["Check","Info","TriangleAlert","X","Archive","Building2","ChevronRight","Edit3","MapPin","Plus","RotateCcw","Search","UserRound"].map(k=>[k,noop]));
const Toast=load("../components/ui/confirmationToast.tsx",{"lucide-react":icons});
let view;
await act(async()=>{view=Renderer.create(React.createElement(Toast,{message:"Failure",tone:"error",duration:20,onClose:()=>close++}));});
assert.equal(timers,0); assert.equal(view.root.findByProps({role:"alert"}).props["aria-live"],"assertive");
await act(async()=>{view.update(React.createElement(Toast,{message:"Pending",tone:"warning",onClose:()=>close++}));});
assert.equal(timers,0);
await act(async()=>{view.update(React.createElement(Toast,{message:"Saved",tone:"success",onClose:()=>close++}));});
assert.equal(timers,1);
await act(async()=>{view.update(React.createElement(Toast,{message:"Saved",tone:"success",onClose:()=>close++}));});
assert.equal(timers,1);
await act(async()=>view.root.findByProps({role:"status"}).props.onMouseEnter());
assert.equal(clear,1);
await act(async()=>view.root.findByProps({"aria-label":"Dismiss notification"}).props.onClick());
assert.equal(close,1); await act(async()=>view.unmount());
let posts=0, resolve, deletes=0, deleteResolve, confirmed=false, focused="";
const deletion=new Promise(r=>deleteResolve=r);
const warehouseFixture={id:"warehouse/fixture",name:"Existing synthetic warehouse",address:"Fixture road",city:"Noida",state:"UP",pincode:"201306"};
window.confirm=message=>{assert.match(message,/Delete warehouse.*Existing synthetic warehouse.*cannot be undone/);return confirmed;};
const pending=new Promise(r=>resolve=r);
const Ops=load("../components/block/operationsManagement.tsx",{
 "lucide-react":icons,"next/link":{default:noop},"@/components/ui/confirmationToast":{default:Toast},"@/lib/utils":{cn:(...x)=>x.filter(Boolean).join(" ")},"@/lib/booking-warehouse":warehouse,
 "@/lib/client-shipment-reference":{clientShipmentReference:()=>""},
 "@/components/ui/pincodeLocation":{PincodeLocationHint:noop,usePincodeLocation:()=>({})},
 "@/lib/pss-api":{getPssErrorDetails:e=>({message:e.message}),pssApi:async(path,options)=>{if(options?.method==="POST"){posts++;return pending;} if(options?.method==="DELETE"){deletes++;assert.equal(path,"/v1/warehouses/warehouse%2Ffixture");return deletion;} return {data:[warehouseFixture]};}}
});
await act(async()=>{view=Renderer.create(React.createElement(Ops,{mode:"warehouses"}),{createNodeMock:element=>element.type==="input"?{focus(){focused=element.props.value}}:null});});
const txt=n=>typeof n==="string"?n:Array.isArray(n)?n.map(txt).join(" "):n?.children?txt(n.children):"";
const button=(label)=>view.root.findAllByType("button").find(n=>txt(n).includes(label));
const click=async label=>{const n=button(label); assert.ok(n,label); await act(async()=>{n.props.onClick();});};
await click("Add warehouse"); await click("Save warehouse");
assert.equal(posts,0); assert.equal(view.root.findAllByProps({role:"alert"}).length,3);
assert.equal(focused,"");
const field=label=>view.root.findAllByType("label").find(n=>txt(n).includes(label)).findByType("input");
for(const name of ["Warehouse name","Address line","PIN code"]){ const n=field(name); assert.equal(n.props["aria-invalid"],true); assert.equal(view.root.findByProps({id:n.props["aria-describedby"]}).props.role,"alert"); }
for(const [label,value] of [["Warehouse name","Fixture"],["Address line","Test address"],["PIN code","110001"]]) await act(async()=>field(label).props.onChange({target:{value}}));
await act(async()=>{const save=button("Save warehouse");save.props.onClick();save.props.onClick();});
assert.equal(posts,1);assert.equal(button("Saving…").props.disabled,true);
await act(async()=>resolve(Promise.reject(Error("Fixture rejected"))));
assert.equal(view.root.findByProps({role:"alert"}).props["aria-live"],"assertive");
assert.equal(field("Warehouse name").props.value,"Fixture");
assert.ok(button("Save warehouse")); await click("Cancel");
const remove=()=>view.root.findByProps({"aria-label":"Delete warehouse Existing synthetic warehouse"});
await act(async()=>remove().props.onClick()); assert.equal(deletes,0); assert.ok(remove());
confirmed=true; await act(async()=>{const n=remove();n.props.onClick();n.props.onClick();}); assert.equal(deletes,1); assert.ok(remove());
await act(async()=>deleteResolve({ok:true})); assert.equal(view.root.findAllByProps({"aria-label":"Delete warehouse Existing synthetic warehouse"}).length,0);
await act(async()=>view.unmount());
console.log("Reel16 actual toast and warehouse form acceptance 3/3 (includes exact warehouse delete confirmation/cancel/replay)");
