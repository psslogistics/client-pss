
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

const source = readFileSync(new URL("../components/auth/auth-screen.tsx", import.meta.url), "utf8");
const submit = source.slice(source.indexOf("  async function submit("), source.indexOf("  async function requestPasswordReset("));
const script = ts.transpileModule(submit, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
async function run({ signUp = true, session = null, error = null, confirm = "fixture-password" } = {}) {
  const calls = [], notices = [], errors = [], pending = [];
  const result = { data: { session }, error };
  const context = vm.createContext({
    signUp, confirm, email: " fixture@example.invalid ", password: "fixture-password", company: "Fixture", contact: "Synthetic", mobile: "0000000000",
    setError: (x) => errors.push(x), setNotice: (x) => notices.push(x), setPending: (x) => pending.push(x),
    window: { location: { origin: "https://local.invalid" } },
    router: { replace: (x) => calls.push(["redirect", x]), refresh: () => calls.push(["refresh"]) },
    supabase: { auth: {
      signUp: async (args) => { calls.push(["signup", args.email]); return result; },
      signInWithPassword: async (args) => { calls.push(["signin", args.email]); return result; },
    } },
  });
  vm.runInContext(script, context);
  await context.submit({ preventDefault() {} });
  return { calls, notices, errors, pending };
}

test("signup with confirmation off takes the issued session directly to the dashboard", async () => {
  const actual = await run({ session: { access_token: "fixture" } });
  assert.deepEqual(actual.calls, [["signup", "fixture@example.invalid"], ["redirect", "/dashboard"], ["refresh"]]);
  assert.equal(actual.notices.at(-1), "");
  assert.deepEqual(actual.pending, [true, false]);
});
test("confirmation-on fallback, password sign-in, and errors remain intact", async () => {
  const requiresConfirmation = await run();
  assert.match(requiresConfirmation.notices.at(-1), /verify your email/i);
  assert.equal(requiresConfirmation.calls.length, 1);
  assert.deepEqual((await run({ signUp: false })).calls, [["signin", "fixture@example.invalid"], ["redirect", "/dashboard"], ["refresh"]]);
  const duplicate = await run({ error: { message: "User already registered" } });
  assert.equal(duplicate.errors.at(-1), "User already registered");
  assert.equal(duplicate.calls.length, 1);
  const mismatch = await run({ confirm: "wrong" });
  assert.equal(mismatch.calls.length, 0);
  assert.match(mismatch.errors.at(-1), /passwords do not match/i);
});
