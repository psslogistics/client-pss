import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";
const source = readFileSync(new URL("../lib/pss-api.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
test("actual pssApi pins support requests to the expected actor and refuses cross-account token refresh", async () => {
  const originalFetch = globalThis.fetch;
  const originalUrl = process.env.NEXT_PUBLIC_PSS_API_URL;
  process.env.NEXT_PUBLIC_PSS_API_URL = "https://synthetic.invalid";
  const records = [];
  const session = (actor, token) => ({ user: { id: actor }, access_token: token });
  let initial = session("actorA", "synthetic-token-a"), refreshed = session("actorB", "synthetic-token-b"), status = 401;
  let refreshCount = 0;
  const mock = { createClient: () => ({ auth: { getSession: async () => ({ data: { session: initial } }), refreshSession: async () => { refreshCount++; return { data: { session: refreshed } }; }, signOut: async () => {} } }) };
  const module = { exports: {} };
  new Function("require", "module", "exports", compiled)(name => { assert.equal(name, "@/lib/supabase/client"); return mock; }, module, module.exports);
  const pssApi = module.exports.pssApi;
  globalThis.fetch = async (url, init) => {
    records.push({ url, init });
    assert.equal(url, "https://synthetic.invalid/v1/tickets");
    assert.ok(!("expectedUserId" in init));
    const currentStatus = status;
    status = 200;
    return new Response(JSON.stringify(currentStatus === 401 ? { error: { message: "expired" } } : { ok: true, data: { id: "ticket" } }), { status: currentStatus });
  };
  try {
    const opts = { method: "POST", expectedUserId: "actorA", headers: { "Idempotency-Key": "fixture-key" }, body: '{"title":"Synthetic"}' };
    initial = session("actorB", "synthetic-token-b");
    await assert.rejects(pssApi("/v1/tickets", opts), /account changed/);
    assert.equal(records.length, 0);
    initial = session("actorA", "synthetic-token-a");
    await assert.rejects(pssApi("/v1/tickets", opts), /account changed/);
    assert.equal(records.length, 1);
    assert.equal(refreshCount, 1);
    assert.equal(new Headers(records[0].init.headers).get("authorization"), "Bearer synthetic-token-a");
    refreshed = session("actorA", "synthetic-token-a-refreshed");
    status = 401;
    await pssApi("/v1/tickets", opts);
    assert.equal(records.length, 3);
    assert.equal(new Headers(records[1].init.headers).get("idempotency-key"), new Headers(records[2].init.headers).get("idempotency-key"));
    assert.equal(new Headers(records[2].init.headers).get("authorization"), "Bearer synthetic-token-a-refreshed");
  } finally {
    globalThis.fetch = originalFetch;
    if (originalUrl === undefined) delete process.env.NEXT_PUBLIC_PSS_API_URL; else process.env.NEXT_PUBLIC_PSS_API_URL = originalUrl;
  }
});
