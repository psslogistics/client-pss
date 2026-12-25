import assert from "node:assert/strict";
import test from "node:test";
import { clientErrorReference } from "../lib/client-error-diagnostic.ts";
test("route error diagnostic is redacted and deduplicated", () => {
 const original=console.error, logged=[];
 console.error=(...args)=>logged.push(args);
 try {
  const error=Object.assign(Error("private-token-and-address"),{digest:"secret@example.com"});
  const ref=clientErrorReference(error,"route");
  assert.match(ref,/^client-/);
  assert.equal(clientErrorReference(error,"route"),ref);
  assert.equal(logged.length,1);
  assert.ok(!JSON.stringify(logged).includes("secret") && !JSON.stringify(logged).includes("private-token"));
  assert.equal(clientErrorReference(Object.assign(Error("secret"),{digest:"12345"}),"global"),"next-12345");
 } finally { console.error=original; }
});
