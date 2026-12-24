import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
const require = createRequire(import.meta.url);
const url = path => new URL("../" + path, import.meta.url);
const origin = "https://fixture.pss.invalid";
const name = "pss_password_recovery";
const worker = "https://worker.fixture.invalid";
const originalFetch = globalThis.fetch;
const originalUrl = process.env.NEXT_PUBLIC_PSS_API_URL;
test.after(() => { globalThis.fetch = originalFetch; if (originalUrl === undefined) delete process.env.NEXT_PUBLIC_PSS_API_URL; else process.env.NEXT_PUBLIC_PSS_API_URL = originalUrl; });
const readModule = (path, injected) => {
  const code = ts.transpileModule(readFileSync(url(path), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const module = { exports: {} };
  new Function("require", "module", "exports", code)(name => name in injected ? injected[name] : require(name), module, module.exports);
  return module.exports;
};

function setup() {
  let actor = "fixture-user-A", sessionId = "fixture-session-A";
  let cookie, recoveryType = "recovery", exchangeError = null, workerResponse;
  const calls = [];
  const auth = {
    exchangeCodeForSession: async (...args) => { calls.push(["exchange", ...args]); return { error: exchangeError, data: { user: { id: actor }, session: { access_token: "synthetic" }, redirectType: recoveryType } }; },
    getSession: async () => ({ data: { session: actor ? { user: { id: actor }, access_token: "synthetic" } : null }, error: null }),
    getUser: async token => { assert.equal(token, "synthetic"); return { data: { user: actor ? { id: actor } : null }, error: null }; },
    getClaims: async token => { assert.equal(token, "synthetic"); return { data: { claims: { sub: actor, session_id: sessionId } }, error: null }; },
    updateUser: async () => { throw Error("Client route must not directly change Auth"); },

  };
  const modules = {
    "@/lib/supabase/server": { createClient: async () => ({ auth }) },
    "next/headers": { cookies: async () => ({ get: key => key === name && cookie ? { value: cookie.value } : undefined }) },
  };
  process.env.NEXT_PUBLIC_PSS_API_URL = worker;
  globalThis.fetch = async (endpoint, init) => {
    assert.equal(endpoint.toString(), worker + "/v1/auth/password-change");
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer synthetic");
    assert.equal(init.redirect, "error");
    calls.push(["update", JSON.parse(init.body)]);
    return workerResponse ? workerResponse() : new Response(JSON.stringify({ ok: true, password_changed: true, setup_complete: true, user_id: actor }), { status: 200 });
  };
  modules["@/lib/password-recovery"] = readModule("lib/password-recovery.ts", modules);
  modules["@/lib/server-password-change"] = readModule("lib/server-password-change.ts", modules);
  const callback = readModule("app/auth/callback/route.ts", modules).GET;
  const status = readModule("app/api/auth/recovery-status/route.ts", modules).GET;
  const reset = readModule("app/api/auth/reset-password/route.ts", modules).POST;
  const clear = readModule("app/api/auth/clear-recovery/route.ts", modules).POST;
  const change = readModule("app/api/auth/change-password/route.ts", modules).POST;
  return {
    callback: (suffix = "code=synthetic&next=/reset-password") => callback(new Request(origin + "/auth/callback?" + suffix)),
    install: response => { cookie = response.cookies.get(name); },
    get cookie() { return cookie; },
    status,
    reset: (password, expected_user_id = "fixture-user-A", expected_session_id = "fixture-session-A") => reset(new Request(origin + "/api/auth/reset-password", { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ password, expected_user_id, expected_session_id }) })),
    change: (password, expected_user_id = "fixture-user-A", expected_session_id = "fixture-session-A", requestOrigin = origin) => change(new Request(origin + "/api/auth/change-password", { method: "POST", headers: { "Content-Type": "application/json", Origin: requestOrigin }, body: JSON.stringify({ password, expected_user_id, expected_session_id }) })),
    clear, calls, setSession: (newActor, newSession) => { actor = newActor; sessionId = newSession; },
    setFlow: type => { recoveryType = type; }, failExchange: () => { exchangeError = new Error("fixture"); },
    failUpdate: () => { workerResponse = () => new Response(JSON.stringify({ ok: false, password_changed: false, error: { message: "opaque provider reason" } }), { status: 400 }); }, setWorkerResponse: fn => { workerResponse = fn; }, setCookie: value => { cookie = { value }; },
  };
}

test("recovery callback cookie reaches both API handlers and forwards exact PKCE flow selector", async () => {
  const f = setup();
  const response = await f.callback("code=synthetic&next=/reset-password&sb_flow_id=fixture-flow");
  f.install(response);
  const cookie = f.cookie;
  assert.equal(cookie.path, "/api/auth");
  assert.equal(cookie.httpOnly, true);
  assert.equal(cookie.secure, true);
  assert.equal(cookie.maxAge, 600);
  assert.notEqual(cookie.value, "1");
  assert.deepEqual(f.calls[0], ["exchange", "synthetic", { flowId: "fixture-flow" }]);
  assert.equal(new URL(response.headers.get("location")).pathname, "/reset-password");
  assert.deepEqual(await (await f.status()).json(), { allowed: true, user_id: "fixture-user-A", session_id: "fixture-session-A" });
});

test("ordinary successful auth or failed recovery exchange does not mint reset proof", async () => {
  const f = setup(); f.setFlow(null);
  assert.equal((await f.callback()).cookies.get(name)?.value || "", "");
  f.setFlow("recovery"); f.failExchange();
  assert.equal((await f.callback()).cookies.get(name)?.value || "", "");
  const validNormal = setup();
  const normal = await validNormal.callback("code=signup-fixture&next=/dashboard&sb_flow_id=signup-flow");
  assert.equal(new URL(normal.headers.get("location")).pathname, "/dashboard");
  assert.equal(normal.cookies.get(name)?.value || "", "");
});

test("recovery proof is bound to the exact authenticated account and session", async () => {
  const f = setup(); f.install(await f.callback());
  f.setSession("fixture-user-B", "fixture-session-B");
  assert.equal((await f.status()).status, 401);
  assert.equal((await f.reset("fixture-new-password")).status, 401);
  f.setSession("fixture-user-A", "different-session");
  assert.equal((await f.status()).status, 401);
  assert.equal((await f.reset("fixture-new-password")).status, 401);
  f.setCookie("1");
  assert.equal((await f.reset("fixture-new-password")).status, 401);
  assert.equal(f.calls.filter(call => call[0] === "update").length, 0);
});

test("invalid typed passwords are rejected; successful update clears the same cookie path atomically in response", async () => {
  const f = setup(); f.install(await f.callback());
  for (const invalid of [0, 123456789, true, ["password"], null, "short"]) assert.equal((await f.reset(invalid)).status, 400);
  const response = await f.reset("fixture-new-password");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, password_changed: true, setup_complete: true, user_id: "fixture-user-A" });
  assert.equal(response.cookies.get(name).path, "/api/auth");
  assert.equal(response.cookies.get(name).maxAge, 0);
  assert.deepEqual(f.calls.filter(call => call[0] === "update"), [["update", { password: "fixture-new-password", expected_user_id: "fixture-user-A", expected_session_id: "fixture-session-A", required: false }]]);
  f.install(response);
  assert.equal((await f.status()).status, 401);
  assert.equal((await f.reset("fixture-other-password")).status, 401);
  assert.equal((await f.clear()).cookies.get(name).path, "/api/auth");
});

test("failed update preserves recovery while no-code request cannot open it", async () => {
  const f = setup(); f.install(await f.callback()); f.failUpdate();
  const response = await f.reset("fixture-new-password");
  assert.equal(response.status, 400);
  assert.equal(response.cookies.get(name), undefined);
  assert.equal((await f.status()).status, 200);
  assert.equal((await f.callback("next=/reset-password")).cookies.get(name)?.value || "", "");
});
test("expired marker and another tab's valid recovery cookie do not authorize the original page", async () => {
  const f = setup(); f.install(await f.callback());
  f.setCookie(JSON.stringify(["fixture-user-A", "fixture-session-A", Date.now() - 1]));
  assert.equal((await f.status()).status, 401);
  f.setSession("fixture-user-B", "fixture-session-B");
  f.install(await f.callback());
  assert.equal((await f.status()).status, 200);
  assert.equal((await f.reset("fixture-new-password")).status, 401);
  assert.equal(f.calls.filter(call => call[0] === "update").length, 0);
});

test("settings route enforces exact actor/session and same origin before a password-only Worker mutation", async () => {
  const f = setup();
  assert.equal((await f.change("fixture-new-password", "other-user")).status, 409);
  assert.equal((await f.change("fixture-new-password", "fixture-user-A", "other-session")).status, 409);
  assert.equal((await f.change("fixture-new-password", "fixture-user-A", "fixture-session-A", "https://cross-site.invalid")).status, 403);
  assert.equal((await f.change("fixture-new-password")).status, 200);
  assert.equal(f.calls.filter(call => call[0] === "update").length, 1);
});

test("malformed or actor-mismatched success and a lost response remain uncertain, never retried", async () => {
  for (const answer of [
    () => new Response("<html>Proxy</html>"),
    () => new Response(JSON.stringify({ ok: true, password_changed: true, setup_complete: true, user_id: "other-actor" })),
    () => { throw Error("Lost after submit"); },
  ]) {
    const f = setup(); f.install(await f.callback()); f.setWorkerResponse(answer);
    const response = await f.reset("fixture-new-password");
    assert.equal(response.status, 503);
    const body = await response.json();
    assert.equal(body.password_changed, null);
    assert.equal(body.ok, false);
    assert.equal(f.calls.filter(call => call[0] === "update").length, 1);
    assert.equal(response.cookies.get(name).maxAge, 0);
  }
});
test("explicit confirmed password change with incomplete workspace setup consumes recovery proof", async () => {
  const f = setup(); f.install(await f.callback()); f.setWorkerResponse(() => new Response(JSON.stringify({ ok: false, password_changed: true, setup_complete: false, error: { code: "fixture", message: "Opaque" } }), { status: 409 }));
  const response = await f.reset("fixture-new-password");
  assert.equal(response.status, 409);
  assert.equal((await response.json()).password_changed, true);
  assert.equal(response.cookies.get(name).maxAge, 0);
  assert.equal(f.calls.filter(call => call[0] === "update").length, 1);
});
