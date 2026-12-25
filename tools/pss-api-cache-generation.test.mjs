import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";
const source = readFileSync(new URL("../lib/pss-api.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const tick = () => new Promise(r => setTimeout(r, 0));
const makeStorage = () => {
  const entries = new Map();
  return {
    get length() { return entries.size; }, key: index => [...entries.keys()][index] ?? null,
    getItem: key => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, value), removeItem: key => entries.delete(key),
  };
};
test("actual pssApi read generations reject late cache writes and pure fresh reads do not rebroadcast", async () => {
  const saved = { window: globalThis.window, sessionStorage: globalThis.sessionStorage, BroadcastChannel: globalThis.BroadcastChannel, fetch: globalThis.fetch, url: process.env.NEXT_PUBLIC_PSS_API_URL };
  process.env.NEXT_PUBLIC_PSS_API_URL = "https://synthetic.invalid";
  const emitted = [], records = [], sessionStorage = makeStorage(), localStorage = makeStorage();
  globalThis.window = { sessionStorage, localStorage, addEventListener() {}, dispatchEvent(event) { emitted.push(event.type); } };
  globalThis.sessionStorage = sessionStorage;
  globalThis.BroadcastChannel = undefined;
  const auth = { getSession: async () => ({ data: { session: { user: { id: "synthetic" }, access_token: "fixture-only" } } }) };
  const module = { exports: {} };
  new Function("require", "module", "exports", compiled)(name => { assert.equal(name, "@/lib/supabase/client"); return { createClient: () => ({ auth }) }; }, module, module.exports);
  const pssApi = module.exports.pssApi;
  const old = deferred(), fresh = deferred();
  let readCount = 0;
  const response = value => new Response(JSON.stringify({ ok: true, value }), { status: 200 });
  globalThis.fetch = async (url, init) => {
    records.push({ url, init });
    if (init.method === "POST") return response("committed");
    assert.equal(init.cache, "no-store");
    readCount++;
    if (readCount === 1) return old.promise;
    if (readCount === 2) return fresh.promise;
    return response("uncached");
  };
  try {
    const before = pssApi("/v1/provider-capabilities");
    await tick();
    await pssApi("/v1/provider-capabilities", { method: "POST", body: "{}" });
    assert.deepEqual(emitted, ["pss-data-invalidated"]);
    const after = pssApi("/v1/provider-capabilities");
    await tick();
    old.resolve(response("old"));
    await before;
    // Before the newer read resolves, the old completion must neither cache
    // stale data nor delete the current deduplication entry.
    const deduplicated = pssApi("/v1/provider-capabilities");
    await tick();
    assert.equal(readCount, 2);
    fresh.resolve(response("fresh"));
    assert.equal((await after).value, "fresh");
    assert.equal((await deduplicated).value, "fresh");
    assert.equal((await pssApi("/v1/provider-capabilities")).value, "fresh");
    await pssApi("/v1/provider-capabilities", { cache: "no-store" });
    assert.deepEqual(emitted, ["pss-data-invalidated"]);
    assert.equal(readCount, 3);
    assert.equal(records.length, 4);
    await pssApi("/v1/provider-capabilities?refresh_provider=1");
    assert.deepEqual(emitted, ["pss-data-invalidated", "pss-data-invalidated"]);
  } finally {
    globalThis.window = saved.window; globalThis.sessionStorage = saved.sessionStorage; globalThis.BroadcastChannel = saved.BroadcastChannel; globalThis.fetch = saved.fetch;
    if (saved.url === undefined) delete process.env.NEXT_PUBLIC_PSS_API_URL; else process.env.NEXT_PUBLIC_PSS_API_URL = saved.url;
  }
});
