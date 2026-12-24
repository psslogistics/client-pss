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

test("an explicitly selected courier is never relabeled from another courier's quote", () => {
  assert.throws(() => readRateCheckQuote({ data: { ...quote, provider_account_id: "other" } }, "requested"), /selected courier/);
  assert.throws(() => readRateCheckQuote({ data: quote }, "requested"), /selected courier/);
  assert.equal(readRateCheckQuote({ data: { ...quote, provider_account_id: "requested" } }, "requested").provider_account_id, "requested");
  assert.deepEqual(readRateCheckQuote({ data: quote }), quote);
});

test("rate-only results with missing/unavailable serviceability stay estimates, not confirmations", async () => {
  const { isRateCheckServiceabilityConfirmed } = await import("../lib/rate-check-quote.ts");
  assert.equal(isRateCheckServiceabilityConfirmed(quote), false);
  assert.equal(isRateCheckServiceabilityConfirmed({ ...quote, serviceability_provenance: "provider_unavailable", serviceability_warning: "Opaque internal reason" }), false);
  assert.equal(isRateCheckServiceabilityConfirmed({ ...quote, serviceability_provenance: "live_provider", serviceability_warning: "Unexpected issue" }), false);
  for (const provenance of ["live_provider", "cached_provider"]) {
    assert.equal(isRateCheckServiceabilityConfirmed({ ...quote, serviceability_provenance: provenance, serviceability_warning: null }), true);
  }
});
