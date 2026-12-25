import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import React from "react";
import Renderer, { act } from "react-test-renderer";
import ts from "typescript";
import * as quotes from "../lib/rate-check-quote.ts";
import { clientReadinessFlags } from "../lib/client-readiness-flags.ts";
import * as packages from "../lib/rate-check-packages.ts";

const require = createRequire(import.meta.url);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const source = readFileSync(new URL("../components/block/pssRateCheck.tsx", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
const account = (id, name) => ({ id, provider: "delhivery", account_name: name, explicitly_configured: true, enabled: true, eligible_for_quotes: true });
const A = account("A", "PSSLOGISTICS10 B2BC"), B = account("B", "PSSCHANDIGARHCARGO6 B2BC");
const label = name => name === A.account_name ? "Heavy Freight" : name === B.account_name ? "Economy Freight" : null;
const quote = (id, name, provenance = "live_provider") => ({ data: { lane: "N1->N2", provider_account_id: id, provider_account_name: name, chargeableWeightKg: 25.2, serviceability_provenance: provenance, serviceability_warning: provenance === "provider_unavailable" ? "SECRET RAW COURIER RESPONSE" : null, lines: [{ code: "freight", label: "Freight", amount: 350 }, { code: "gst", label: "GST", amount: 63 }], total: 413 } });
let accounts, quoteHandler, calls;
const mocks = {
  "@/lib/client-readiness-flags": { clientReadinessFlags },
  "lucide-react": { Calculator: () => null, ChevronDown: () => null },
  "@/lib/pss-api": { pssApi: async (path, options) => {
    if (path === "/v1/provider-account-policies") { if (accounts === null) throw Error("Offline"); return { data: accounts }; }
    assert.equal(path, "/v1/pricing/quotes"); const payload = JSON.parse(options.body); calls.push(payload);
    return quoteHandler(payload);
  } },
  "@/lib/client-pricing-data": { delhiveryB2BAccountLabel: label },
  "@/lib/rate-check-quote": quotes,
  "@/lib/rate-check-packages": packages,
  "@/components/ui/pincodeLocation": { PincodeLocationHint: () => null, usePincodeLocation: () => ({ location: null, lookupState: "idle" }) },
};
const module = { exports: {} };
new Function("require", "module", "exports", js)(name => name in mocks ? mocks[name] : require(name), module, module.exports);
const Component = module.exports.default;
const nodeText = node => Array.isArray(node) ? node.map(nodeText).join(" ") : typeof node === "string" ? node : node?.children ? nodeText(node.children) : "";
const delay = () => new Promise(r => setTimeout(r, 0));
const flush = () => act(async () => { await delay(); });
let view;
const text = () => JSON.stringify(view.toJSON());
const field = (title, type = "input", groupIndex = 0) => view.root.findAllByType("label").filter(n => nodeText(n).includes(title) && n.findAllByType(type).length)[groupIndex].findAllByType(type)[0];
const click = async title => { const btn = view.root.findAllByType("button").find(n => nodeText(n).includes(title)); assert.ok(btn, title); await act(async () => btn.props.onClick()); await flush(); };
const change = async (input, value) => { await act(async () => input.props.onChange({ target: { value, checked: value } })); };
const mount = async (list, handler) => { accounts = list; quoteHandler = handler; calls = []; await act(async () => { view = Renderer.create(React.createElement(Component)); }); await flush(); };
const unmount = async () => { await act(async () => view.unmount()); view = undefined; };
const fill = async () => {
  await change(field("Pickup pincode"), "201306");
  await change(field("Delivery pincode"), "248001");
  await change(field("Weight (kg)"), "20");
  await change(field("Invoice value"), "1500");
};
const resultDetails = () => view.root.findAllByType("details").map(nodeText);

let passed = 0;
try {
  await mount([A, B], async payload => payload.provider_account_id === "A" ? quote("B", B.account_name) : quote("B", B.account_name, "provider_unavailable"));
  await fill(); await click("Calculate PSS rate");
  assert.equal(calls.length, 2);
  assert.equal(resultDetails().length, 1);
  assert.match(resultDetails()[0], /Economy Freight/);
  assert.ok(text().includes("Some selected accounts could not return a quote"));
  assert.ok(text().includes("availability could not be confirmed") && !text().includes("SECRET RAW COURIER RESPONSE"));
  await unmount(); passed++;

  await mount([A, B], async payload => quote(payload.provider_account_id, payload.provider_account_id === "A" ? A.account_name : B.account_name));
  await fill(); await click("Add another box size");
  for (const [idx, group] of [[0, ["2","50","40","30"]], [1, ["3","20","10","10"]]]) for (const [i, title] of ["Number of boxes","Length (cm)","Width (cm)","Height (cm)"].entries()) await change(field(title, "input", idx), group[i]);
  await change(field("Payment mode","select"), "cod");
  await change(field("Include risk cover"), true);
  await click("Carrier Risk");
  await change(field("Appointment delivery"), true);
  await change(field("Delivery type","select"), "csd_army");
  await click("Calculate PSS rate");
  assert.equal(resultDetails().length, 2);
  assert.ok(!text().includes("availability could not be confirmed"));
  for (const payload of calls) {
    assert.deepEqual(payload.dimensions, [{quantity:2,length:50,width:40,height:30},{quantity:3,length:20,width:10,height:10}]);
    assert.equal(payload.volumetric_weight_kg,25.2);
    assert.equal(payload.payment_mode,"cod"); assert.equal(payload.risk_type,"carrier");
    assert.equal(payload.appointment_delivery,true); assert.equal(payload.delivery_service,"csd_army");
    assert.equal(payload.preview_only,true);
  }
  await unmount(); passed++;

  let resolve;
  const pending = new Promise(r => resolve = r);
  await mount([A], () => pending);
  await fill(); await click("Calculate PSS rate");
  await change(field("Weight (kg)"), "30");
  await act(async () => resolve(quote("A",A.account_name)));
  await flush(); assert.equal(resultDetails().length, 0);
  await unmount(); passed++;

  await mount(null, async payload => { assert.equal(payload.provider_account_id, undefined); return quote(null,null,"provider_unavailable"); });
  await fill(); await click("Calculate PSS rate");
  assert.equal(resultDetails().length,1);
  assert.ok(text().includes("availability could not be confirmed"));
  await unmount(); passed++;

  await mount([A], async payload => quote(payload.provider_account_id, A.account_name));
  await fill(); await click("Add another box size");
  for (const [idx, group] of [[0, ["2","50","40","30"]], [1, ["3","20","10","10"]]]) for (const [i, title] of ["Number of boxes","Length (cm)","Width (cm)","Height (cm)"].entries()) await change(field(title, "input", idx), group[i]);
  await click("Calculate PSS rate");
  const previous = calls.length;
  await act(async () => view.root.findByProps({"aria-label":"Remove box group 2"}).props.onClick());
  assert.equal(resultDetails().length, 0);
  await click("Undo removal");
  assert.equal(calls.length, previous);
  assert.equal(field("Length (cm)", "input", 1).props.value,"20");
  assert.equal(resultDetails().length, 0);
  await click("Calculate PSS rate");
  assert.deepEqual(calls.at(-1).dimensions, [{quantity:2,length:50,width:40,height:30},{quantity:3,length:20,width:10,height:10}]);
  await act(async () => view.root.findByProps({"aria-label":"Remove box group 2"}).props.onClick());
  await change(field("Weight (kg)"),"30");
  assert.ok(!text().includes("Undo removal"));
  await unmount(); passed++;

  console.log("Actual rate-check component acceptance: " + passed + "/" + passed);
} finally { if (view) await unmount(); }