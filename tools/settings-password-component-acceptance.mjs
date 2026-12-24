import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import React from "react";
import Renderer, { act } from "react-test-renderer";
import ts from "typescript";

const require = createRequire(import.meta.url);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const source = readFileSync(new URL("../components/block/settings.tsx", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
let actor, sessionId, calls, nextResponse;
const mocks = {
  "lucide-react": new Proxy({}, { get: (_, key) => key === "__esModule" ? true : () => null }),
  "@/lib/utils": { cn: (...values) => values.filter(Boolean).join(" ") },
  "@/lib/pss-api": { pssApi: async path => path === "/v1/preferences" ? { data: { preferences:{} } } : { data:{} }, getPssErrorDetails: e => ({ message:e.message }) },
  "@/lib/supabase/client": { createClient: () => ({ auth: { getClaims: async () => ({ data: { claims: { sub:actor, session_id:sessionId } } }), updateUser: () => { throw Error("Direct Auth mutation forbidden"); } }, rpc: () => { throw Error("Direct setup-clear RPC forbidden"); } }) },
  "@/components/ui/skeleton": { SkeletonFormSection: () => null },
};
const module = { exports: {} };
new Function("require", "module", "exports", js)(name => name in mocks ? mocks[name] : require(name), module, module.exports);
const Component = module.exports.default;
const oldFetch = globalThis.fetch;
globalThis.fetch = async (path, init) => {
  assert.equal(path, "/api/auth/change-password");
  const data=JSON.parse(init.body);calls.push(data);return nextResponse(data);
};
const json = (value,status=200) => new Response(JSON.stringify(value),{status});
const nodeText=n=>Array.isArray(n)?n.map(nodeText).join(" "):typeof n==="string"?n:n?.children?nodeText(n.children):"";
let view;
const flush=async()=>act(async()=>{await new Promise(r=>setTimeout(r,0))});
const contains=value=>JSON.stringify(view.toJSON()).includes(value);
const button=text=>view.root.findAllByType("button").find(n=>nodeText(n).includes(text));
const dialog=()=>view.root.findAllByProps({role:"dialog"})[0];
const click=async(text)=>{const b=button(text);assert.ok(b,text);await act(async()=>b.props.onClick());await flush()};
const open=async(handler)=>{actor="A";sessionId="S1";calls=[];nextResponse=handler;await act(async()=>{view=Renderer.create(React.createElement(Component))});await flush();await click("Security");await click("Change password");assert.ok(dialog());await act(async()=>{for(const input of dialog().findAllByType("input"))input.props.onChange({target:{value:"fixture-new-password"}})});};
const send=()=>dialog().findAllByType("button").find(n=>nodeText(n).includes("Change password")).props.onClick();
const unmount=async()=>{await act(async()=>view.unmount());view=undefined};
let passed=0;
try{
  await open(async data=>json({ok:true,password_changed:true,setup_complete:true,user_id:data.expected_user_id}));
  await act(async()=>send());await flush();
  assert.equal(calls.length,1);assert.deepEqual(calls[0],{password:"fixture-new-password",expected_user_id:"A",expected_session_id:"S1"});
  assert.ok(contains("Password changed successfully")&&!dialog());await unmount();passed++;

  await open(async data=>{assert.equal(data.expected_user_id,"A");assert.equal(data.expected_session_id,"S1");return json({ok:false,password_changed:false,setup_complete:false,error:"Your account changed. Reopen settings before continuing."},409)});
  actor="B";sessionId="S2";await act(async()=>send());await flush();assert.ok(contains("Your account changed")&&!dialog()&&!contains("Password changed successfully"));await unmount();passed++;

  let resolve;
  const pending=new Promise(r=>resolve=r);
  await open(()=>pending);
  const action=dialog().findAllByType("button").find(n=>nodeText(n).includes("Change password")).props.onClick;
  await act(async()=>{action();action()});assert.equal(calls.length,1);
  await act(async()=>resolve(new Response("<html>Proxy</html>")));await flush();assert.ok(contains("could not be confirmed")&&!dialog()&&!contains("Password changed successfully"));await unmount();passed++;

  await open(async()=>json({ok:false,password_changed:true,setup_complete:false,error:"Workspace pending"},409));
  await act(async()=>send());await flush();assert.ok(contains("password was updated")&&!dialog()&&!contains("Password changed successfully"));await unmount();passed++;
  console.log("Actual settings password component acceptance: "+passed+"/"+passed);
}finally{if(view)await unmount();globalThis.fetch=oldFetch;}