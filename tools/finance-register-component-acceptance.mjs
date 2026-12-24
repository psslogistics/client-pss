import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import React from "react";
import Renderer, { act } from "react-test-renderer";
import ts from "typescript";
import * as finance from "../lib/finance-contract.ts";
import * as dates from "../lib/billing-date.ts";
import * as weight from "../lib/recorded-shipment-weight.ts";
import * as invoice from "../lib/invoice-contract.ts";
import * as reference from "../lib/client-shipment-reference.ts";
const require = createRequire(import.meta.url);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let fetcher, calls, exports, actor;
const icons = new Proxy({}, { get: (_, name) => name === "__esModule" ? true : () => null });
const mocks = {
  "lucide-react": icons, "@/lib/pss-api": { pssApi: async (path, options) => { calls.push({path,options}); return fetcher(path, options); }, getPssErrorDetails: error => ({message:error.message}) },
  "@/lib/finance-contract": finance, "@/lib/billing-date": dates, "@/lib/recorded-shipment-weight": weight, "@/lib/invoice-contract": invoice, "@/lib/client-shipment-reference": reference,
  "@/lib/date-format": { formatDate: value => value }, "@/lib/invoice-pdf": { downloadInvoicePdf: () => {} },
  "@/lib/billing-export": { downloadBillingExport: (rows,days) => exports.push({rows,days}) },
  "@/lib/supabase/client": { createClient: () => ({ auth: { getSession: async () => ({data:{session:{user:{id:actor}}}}) } }) },
  "@/components/ui/skeleton": { SkeletonKpi: () => null, SkeletonTable: () => null },
};
const load = path => {
  const source = readFileSync(new URL("../components/block/" + path + ".tsx", import.meta.url), "utf8");
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const module = { exports: {} }; new Function("require", "module", "exports", js)(name => name in mocks ? mocks[name] : require(name), module, module.exports);
  return module.exports.default;
};
const Wallet = load("walletManagement"), Billing = load("billingInvoiceManagement");
const row = { id:"A", amount:100, status:"paid", client_id:"fixture", linked_shipment_id:"ship", lr_number:"LR", shipment_link_status:"linked", created_at:"2026-12-24T00:00:00Z" };
const tx = {...row,status:"posted",type:"credit",balance_after:100};
const delay = () => new Promise(r=>setTimeout(r,0));
const flush = () => act(async()=>{await delay()});
const nodeText = node => Array.isArray(node) ? node.map(nodeText).join(" ") : typeof node === "string" ? node : node?.children ? nodeText(node.children) : "";
let view;
const contains = value => JSON.stringify(view.toJSON()).includes(value);
const mount = async (Component, handler) => { actor="fixture";calls=[];exports=[];fetcher=handler;await act(async()=>{view=Renderer.create(React.createElement(Component))});await flush(); };
const unmount = async () => { await act(async()=>view.unmount());view=undefined; };
const button = value => view.root.findAllByType("button").find(n=>nodeText(n).includes(value));
const click = async value => { const target=button(value);assert.ok(target,value);await act(async()=>target.props.onClick());await flush(); };
let passed=0;
try {
  for (const [Component, emptyText] of [[Wallet,"No wallet transactions found"],[Billing,"No billing records found"]]) {
    await mount(Component,async()=>({ok:true}));
    assert.ok(!contains(emptyText), "Malformed finance response must not masquerade as an empty register");
    assert.ok(contains("could not be loaded"));
    await unmount();passed++;
  }
  let walletReads=0;
  await mount(Wallet,async()=>({data:[{...tx,balance_after:++walletReads*100}]}));
  assert.ok(contains("100.00"));
  await click("Refresh");
  assert.ok(contains("200.00"));
  assert.ok(calls.every(c=>c.options?.cache==="no-store"));
  await unmount();passed++;

  let rangeResolve;
  const deferred = new Promise(r=>rangeResolve=r);
  await mount(Billing,async path=>path.includes("?")?deferred:{data:[row]});
  const first=button("15 days");
  await act(async()=>{first.props.onClick();first.props.onClick();});
  const rangeCall=calls.find(c=>c.path.includes("?"));
  assert.ok(rangeCall);
  assert.equal(calls.filter(c=>c.path.includes("?")).length,1);
  assert.equal(rangeCall.options?.expectedUserId,"fixture");
  assert.equal(rangeCall.options?.cache,"no-store");
  const params=new URL(rangeCall.path,"https://fixture.invalid").searchParams;
  actor="another-actor";
  await act(async()=>rangeResolve({data:[row],applied_range:{start_at:params.get("start_at"),end_before:params.get("end_before")}}));
  await flush();
  assert.equal(exports.length,0);
  assert.ok(contains("account changed"));
  await unmount();passed++;
  console.log("Actual finance register acceptance: "+passed+"/"+passed);
} finally { if(view) await unmount(); }