import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import React from "react";
import Renderer, { act } from "react-test-renderer";
import ts from "typescript";

const require = createRequire(import.meta.url);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const source = readFileSync(new URL("../app/reset-password/page.tsx", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
const navigations = [];
const router = { replace: path => navigations.push(path) };
const mocks = { "next/navigation": { useRouter: () => router }, "next/link": { default: ({ children, href }) => React.createElement("a", { href }, children), __esModule: true }, "@/components/auth/auth-shell": { default: ({ children }) => React.createElement("main", null, children), __esModule: true } };
const module = { exports: {} };
new Function("require", "module", "exports", js)(name => name in mocks ? mocks[name] : require(name), module, module.exports);
const Page = module.exports.default;
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
const originalFetch = globalThis.fetch, originalWindow = globalThis.window;
globalThis.window = { setTimeout, clearTimeout };
const flush = async () => { await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); }); };
let view;
const display = text => JSON.stringify(view.toJSON()).includes(text);
const form = () => view.root.findAllByType("form")[0];
const deferred = () => { let resolve; const promise = new Promise(r => resolve = r); return { promise, resolve }; };
const mount = async fetcher => { globalThis.fetch = fetcher; navigations.length = 0; await act(async () => { view = Renderer.create(React.createElement(Page)); }); await flush(); };
const unmount = async () => { await act(async () => view.unmount()); view = undefined; };
const fill = async () => { await act(async () => { for (const field of view.root.findAllByType("input")) field.props.onChange({ target: { value: "fixture-password" } }); }); };
const submit = () => form().props.onSubmit({ preventDefault() {} });

let passed = 0;
try {
  await mount(async () => new Response("<html>Proxy login</html>", { status: 200 }));
  assert.equal(form(), undefined, "HTML recovery status should never allow password entry");
  assert.ok(display("Unable to verify") && display("Retry verification"));
  await unmount(); passed++;

  let statusCalls = 0;
  await mount(async () => { if (++statusCalls === 1) throw Error("Offline fixture"); return json({ allowed: true, user_id: "A", session_id: "S" }); });
  assert.equal(form(), undefined);
  assert.ok(display("Unable to verify"));
  const retry = view.root.findAllByType("button").find(x => String(x.props.children).includes("Retry"));
  await act(async () => retry.props.onClick());
  await flush(); assert.ok(form());
  await unmount(); passed++;

  let updateCalls = 0, clearCalls = 0;
  const wait = deferred();
  await mount(async (path) => {
    if (path.endsWith("recovery-status")) return json({ allowed: true, user_id: "A", session_id: "S" });
    if (path.endsWith("clear-recovery")) { clearCalls++; return json({ ok: true }); }
    updateCalls++; return wait.promise;
  });
  await fill();
  let first, second;
  await act(async () => { first = submit(); second = submit(); });
  assert.equal(updateCalls, 1, "double click is locked while recovery mutation runs");
  await act(async () => wait.resolve(json({ ok: true, password_changed: true, setup_complete: true, user_id: "A" })));
  await act(async () => { await Promise.all([first, second]); });
  assert.ok(display("Password updated"));
  assert.equal(clearCalls, 0, "server consumes the reset proof with the confirmed response");
  await unmount(); passed++;

  await mount(async path => path.endsWith("recovery-status") ? json({ allowed: true, user_id: "A", session_id: "S" }) : json({}));
  await fill();
  await act(async () => { await submit(); });
  assert.ok(display("could not confirm") && !display("Password updated"));
  await unmount(); passed++;

  await mount(async path => path.endsWith("recovery-status") ? json({ allowed: true, user_id: "A", session_id: "S" }) : json({ error: "Recovery link expired" }, 401));
  await fill(); await act(async () => { await submit(); });
  assert.ok(display("new reset link") && !form());
  await unmount(); passed++;
  console.log("Reset password actual component acceptance: " + passed + "/" + passed);
} finally {
  if (view) await unmount();
  globalThis.fetch = originalFetch;
  globalThis.window = originalWindow;
}