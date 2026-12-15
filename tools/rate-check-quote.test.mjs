import assert from "node:assert/strict";
import { test } from "node:test";
import { readRateCheckQuote } from "../lib/rate-check-quote.ts";

const quote = { lane: "N1->N2", chargeableWeightKg: 34.8, lines: [{ code: "freight", label: "Freight", amount: 300 }, { code: "discount", label: "Discount", amount: -50 }], total: 250 };
test("a complete quote keeps a negative discount and an optional fallback flag", () => {
  assert.deepEqual(readRateCheckQuote({ data: quote }), quote);
  assert.equal(readRateCheckQuote({ data: { ...quote, pricing_matrix_fallback: true } }).pricing_matrix_fallback, true);
});
test("a malformed quote cannot crash the whole result or appear as a valid price", async () => {
  for (const invalid of [undefined, {}, { ...quote, total: "0" }, { ...quote, total: Infinity }, { ...quote, lines: [] }, { ...quote, lines: [null] }, { ...quote, chargeableWeightKg: 0 }, { ...quote, provider_account_name: [] }]) {
    assert.throws(() => readRateCheckQuote({ data: invalid }), /incomplete quote/);
  }
  const results = await Promise.allSettled([quote, null].map(async data => readRateCheckQuote({ data })));
  assert.deepEqual(results.map(result => result.status), ["fulfilled", "rejected"]);
});
