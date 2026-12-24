import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import React from "react";
import Renderer, { act } from "react-test-renderer";
import ts from "typescript";

const require=createRequire(import.meta.url);
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const source=readFileSync(new URL("../components/block/clientKycForm.tsx",import.meta.url),"utf8");
const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
let actor, profile, docs, memberships, getUserHandler, uploadHandler, rpcHandler, calls;
const makeProfile=()=>({client_id:"fixture-client",status:"draft",gst_number:"SYNTHETIC-GST",pan_number:"SYNTHETIC-PAN",aadhaar_number:"SYNTHETIC",mobile_number:"0000000000",phone_verified_at:null,review_notes:null});
const auth={ getUser: async()=>getUserHandler(), onAuthStateChange: ()=>({data:{subscription:{unsubscribe(){}}}}) };
const from=table=>{
  let updating=false,fields;
  const fetchRows=async()=>{
    if(table==="client_memberships") return {data:memberships,error:null};
    if(table==="client_kyc_profiles") { if(updating){profile={...profile,...fields};calls.push(["update",fields]);} return {data:profile,error:null}; }
    if(table==="client_kyc_documents") return {data:docs,error:null};
    throw Error("Unexpected table "+table);
  };
  const chain={select(){return chain},eq(){return chain},order(field,options){if(table==="client_memberships")calls.push(["order",field,options]);return chain},limit(){return chain},update(x){updating=true;fields=x;return chain},maybeSingle:async()=>table==="client_memberships"?{data:memberships[0]??null,error:null}:fetchRows(),single:fetchRows,then(resolve,reject){return fetchRows().then(resolve,reject)}};
  return chain;
};
const supabase={
  auth,from,
  storage:{from:()=>({upload:async(path,file,options)=>{calls.push(["upload",path,options]);return uploadHandler(path,file)},remove:async(...args)=>{calls.push(["remove",args]);return {error:null}}})},
  rpc:async(name,args)=>{calls.push(["rpc",name,args]);return rpcHandler(name,args)},
};
const mocks={"lucide-react":new Proxy({}, {get:(_,name)=>name==="__esModule"?true:()=>null}),"@/lib/supabase/client":{createClient:()=>supabase},"@/lib/client-verification-cache":{clearClientVerificationCache(){}}, "@/components/ui/skeleton":{SkeletonFormSection:()=>null}};
const module={exports:{}};new Function("require","module","exports",js)(name=>name in mocks?mocks[name]:require(name),module,module.exports);
const Component=module.exports.default;
const file=new File(["%PDF-synthetic"],"fixture.pdf",{type:"application/pdf"});
let view;
const flush=()=>act(async()=>{await new Promise(r=>setTimeout(r,0))});
const contains=value=>JSON.stringify(view.toJSON()).includes(value);
const nodeText=n=>Array.isArray(n)?n.map(nodeText).join(" "):typeof n==="string"?n:n?.children?nodeText(n.children):"";
const input=()=>view.root.findAllByType("input").find(n=>n.props.type==="file");
const button=text=>view.root.findAllByType("button").find(n=>nodeText(n).includes(text));
const count=type=>calls.filter(x=>x[0]===type).length;
const mount=async ({getUser,upload,rpc,memberRows}={})=>{
  actor="A";profile=makeProfile();docs=[];memberships=memberRows??[{client_id:"fixture-client"}];calls=[];
  getUserHandler=getUser??(async()=>({data:{user:actor?{id:actor}:null},error:null}));
  uploadHandler=upload??(async()=>({data:{},error:null}));
  rpcHandler=rpc??(async(name,args)=>({data:{client_id:profile.client_id,document_type:args.p_document_type,object_path:args.p_object_path,status:"submitted"},error:null}));
  await act(async()=>{view=Renderer.create(React.createElement(Component))});await flush();
};
const unmount=async()=>{await act(async()=>view.unmount());view=undefined};
let passed=0;
try {
  let release;const pending=new Promise(r=>release=r);
  await mount({upload:()=>pending});
  const upload=input().props.onChange;
  await act(async()=>{upload({target:{files:[file]}});upload({target:{files:[file]}})});await flush();
  const uploads=count("upload");
  await act(async()=>release({data:{},error:null}));await flush();
  assert.equal(uploads,1,"Rapid duplicate clicks must issue one storage upload");
  assert.equal(count("rpc"),1);
  await unmount();passed++;

  await mount({rpc:async()=>{throw Error("Lost upload metadata response")}});
  await act(async()=>input().props.onChange({target:{files:[file]}}));await flush();
  assert.ok(contains("could not be confirmed"));
  assert.equal(input().props.disabled,false);
  assert.equal(count("remove"),0);
  await unmount();passed++;

  let authChecks=0;
  await mount({getUser:async()=>{if(++authChecks===1)throw Error("Offline");return {data:{user:{id:"A"}},error:null}}});
  assert.ok(contains("KYC details could not be loaded"));
  const retry=button("Retry KYC");assert.ok(retry);
  await act(async()=>retry.props.onClick());await flush();
  assert.equal(input().props.disabled,false);
  await unmount();passed++;

  await mount({upload:async()=>{actor="B";return {data:{},error:null}}});
  await act(async()=>input().props.onChange({target:{files:[file]}}));await flush();
  assert.equal(count("upload"),1);
  assert.equal(count("rpc"),0,"Actor switch must not commit document metadata");
  assert.equal(count("remove"),0,"Do not delete uncertain object using the next actor");
  assert.ok(contains("account changed"));
  await unmount();passed++;

  await mount({memberRows:[{client_id:"fixture-client"},{client_id:"other-client"}]});
  assert.equal(input().props.disabled,false,"Existing primary/oldest selection must remain compatible");
  assert.deepEqual(calls.filter(c=>c[0]==="order").slice(0,2),[["order","is_primary",{ascending:false,nullsFirst:false}],["order","assigned_at",{ascending:true}]]);
  await unmount();passed++;

  await mount({upload:async()=>{memberships=[{client_id:"other-client"}];return {data:{},error:null}}});
  await act(async()=>input().props.onChange({target:{files:[file]}}));await flush();
  assert.equal(count("upload"),1);
  assert.equal(count("rpc"),0,"A reassignment must not commit document metadata");
  assert.ok(contains("account changed"));
  await unmount();passed++;
  console.log("Actual KYC recovery component acceptance: "+passed+"/"+passed);
}finally{if(view)await unmount()}