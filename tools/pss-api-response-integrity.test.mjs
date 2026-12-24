import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";

const compiled = ts.transpileModule(readFileSync(new URL("../lib/pss-api.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const session = (id, token) => ({ user: { id }, access_token: token });
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
const documentResponse = () => new Response(new Uint8Array([37, 80, 68, 70, 45, 49]), { status: 200, headers: { "Content-Type": "application/pdf" } });

async function fixture(run) {
  const fetchBefore = globalThis.fetch;
  const urlBefore = process.env.NEXT_PUBLIC_PSS_API_URL;
  process.env.NEXT_PUBLIC_PSS_API_URL = "https://synthetic.invalid";
  let current = session("A", "fixture-token-A"), refresh = session("A", "fixture-token-refresh-A");
  let signedOut = 0;
  const auth = { getSession: async () => ({ data: { session: current } }), refreshSession: async () => ({ data: { session: refresh } }), signOut: async () => { signedOut++; } };
  const mod = { exports: {} };
  new Function("require", "module", "exports", compiled)(name => { assert.equal(name, "@/lib/supabase/client"); return { createClient: () => ({ auth }) }; }, mod, mod.exports);
  try { await run({ ...mod.exports, setSession: value => { current = value; }, setRefresh: value => { refresh = value; }, signedOut: () => signedOut }); }
  finally {
    globalThis.fetch = fetchBefore;
    if (urlBefore === undefined) delete process.env.NEXT_PUBLIC_PSS_API_URL;
    else process.env.NEXT_PUBLIC_PSS_API_URL = urlBefore;
  }
}

test("HTML, invalid JSON, and missing/false acknowledgement never produce a successful mutation", async () => {
  await fixture(async ({ pssApi }) => {
    const candidates = [
      () => new Response("<html>Login</html>", { status: 200, headers: { "Content-Type": "text/html" } }),
      () => new Response("{broken", { status: 200, headers: { "Content-Type": "application/json" } }),
      () => json({}),
      () => json(null),
      () => json({ ok: false, error: { user_safe_message: "Not confirmed" } }),
    ];
    for (const build of candidates) {
      globalThis.fetch = async () => build();
      await assert.rejects(pssApi("/v1/warehouses/fixture", { method: "DELETE" }), /confirm|valid|response/i);
    }
    globalThis.fetch = async () => json({ ok: true, data: { id: "fixture", deleted: true } });
    assert.deepEqual((await pssApi("/v1/warehouses/fixture", { method: "DELETE" })).data, { id: "fixture", deleted: true });
  });
});

test("a malformed successful GET is never cached as an empty wallet or billing register", async () => {
  await fixture(async ({ pssApi }) => {
    let count = 0;
    globalThis.fetch = async () => ++count === 1 ? new Response("<html>Oops</html>", { status: 200 }) : json({ ok: true, data: [{ id: "wallet" }] });
    await assert.rejects(pssApi("/v1/wallet"), /valid|response/i);
    assert.deepEqual((await pssApi("/v1/wallet")).data, [{ id: "wallet" }]);
    assert.equal(count, 2);
  });
});

test("HeadersInit forms keep custom headers and stable idempotency but cannot override the authenticated token", async () => {
  await fixture(async ({ pssApi }) => {
    for (const headers of [new Headers({ authorization: "Bearer caller-override", "Idempotency-Key": "fixture-key-1", "X-Trace": "fixture" }), [["Authorization", "Bearer caller-override"], ["Idempotency-Key", "fixture-key-2"], ["X-Trace", "fixture"]], { Authorization: "Bearer caller-override", "Idempotency-Key": "fixture-key-3", "X-Trace": "fixture" }]) {
      const requests = [];
      globalThis.fetch = async (_, init) => {
        requests.push(new Headers(init.headers));
        return requests.length === 1 ? json({ ok: false }, 401) : json({ ok: true, data: { id: "fixture" } });
      };
      await pssApi("/v1/tickets", { method: "POST", body: "{}", headers });
      assert.equal(requests[0].get("authorization"), "Bearer fixture-token-A");
      assert.equal(requests[1].get("authorization"), "Bearer fixture-token-refresh-A");
      for (const received of requests) {
        assert.equal(received.get("idempotency-key"), new Headers(headers).get("idempotency-key"));
        assert.equal(received.get("x-trace"), "fixture");
        assert.equal(received.get("content-type"), "application/json");
      }
    }
  });
});

test("document retry does not cross authenticated accounts after a 401", async () => {
  await fixture(async ({ pssApiFile, setRefresh }) => {
    setRefresh(session("B", "fixture-token-B"));
    const requests = [];
    globalThis.fetch = async (_, init) => { requests.push(new Headers(init.headers)); return requests.length === 1 ? json({ ok: false }, 401) : documentResponse(); };
    await assert.rejects(pssApiFile("/v1/documents/fixture"), /account changed/);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].get("authorization"), "Bearer fixture-token-A");
  });
});

test("an expired document session gets cleared on unrecoverable 401 and valid same-account refresh works", async () => {
  await fixture(async ({ pssApiFile, setRefresh, signedOut }) => {
    let count = 0;
    globalThis.fetch = async () => ++count === 1 ? json({ ok: false }, 401) : documentResponse();
    const { blob, contentType } = await pssApiFile("/v1/documents/fixture");
    assert.equal(blob.size, 6);
    assert.equal(contentType, "application/pdf");
    setRefresh(null);
    globalThis.fetch = async () => json({ ok: false }, 401);
    await assert.rejects(pssApiFile("/v1/documents/fixture"), /session has expired/i);
    assert.equal(signedOut(), 1);
  });
});

test("HTML, JSON error envelopes and empty downloads never become downloaded documents", async () => {
  await fixture(async ({ pssApiFile }) => {
    for (const response of [new Response("<html>Login</html>", { headers: { "Content-Type": "text/html" } }), json({ ok: false }), new Response(new Uint8Array(), { headers: { "Content-Type": "application/pdf" } })]) {
      globalThis.fetch = async () => response;
      await assert.rejects(pssApiFile("/v1/documents/fixture"), /document|download/i);
    }
  });
});
test("a document arriving after a different account signs in is never handed to the caller", async () => {
  await fixture(async ({ pssApiFile, setSession }) => {
    globalThis.fetch = async () => { setSession(session("B", "fixture-token-B")); return documentResponse(); };
    await assert.rejects(pssApiFile("/v1/documents/fixture"), /account changed/);
  });
});

test("file timeout remains active until response body completes", async () => {
  await fixture(async ({ pssApiFile }) => {
    const originalSetTimeout = globalThis.setTimeout;
    globalThis.setTimeout = (fn, ms, ...args) => originalSetTimeout(fn, ms === 45000 ? 10 : ms, ...args);
    try {
      globalThis.fetch = async (_, { signal }) => new Response(new ReadableStream({
        start(controller) {
          signal.addEventListener("abort", () => controller.error(new DOMException("Aborted", "AbortError")), { once: true });
          originalSetTimeout(() => { if (!signal.aborted) controller.close(); }, 70);
        },
      }), { headers: { "Content-Type": "application/pdf" } });
      await assert.rejects(pssApiFile("/v1/documents/fixture"), /timed out/);
    } finally { globalThis.setTimeout = originalSetTimeout; }
  });
});
