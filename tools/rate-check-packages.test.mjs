import assert from "node:assert/strict";
import { test } from "node:test";
import { blankRateCheckBoxGroup, maxRateCheckBoxGroups, rateCheckPackages } from "../lib/rate-check-packages.ts";

const large = { id: 1, quantity: "2", length: "50", width: "40", height: "30" };
const small = { id: 2, quantity: "3", length: "20", width: "10", height: "10" };
test("Rate Check sends every size group and counts equal-size boxes", () => {
  assert.deepEqual(rateCheckPackages([large, small, blankRateCheckBoxGroup(3)]), {
    dimensions: [{ quantity: 2, length: 50, width: 40, height: 30 }, { quantity: 3, length: 20, width: 10, height: 10 }],
    legacyVolumeKg: 25.2,
  });
  assert.deepEqual(rateCheckPackages([blankRateCheckBoxGroup(1)]), { dimensions: [], legacyVolumeKg: 0 });
});
test("Rate Check rejects partial groups, fractional counts, and overflowing dimensions", () => {
  for (const group of [{ ...small, length: "" }, { ...small, quantity: "1.2" }, { ...small, height: "0" }, { ...small, width: "1e309" }, { ...small, width: "1e308", length: "1e308" }]) {
    assert.match(rateCheckPackages([large, group]).error, /Box group 2/);
  }
  assert.match(rateCheckPackages(Array.from({ length: maxRateCheckBoxGroups + 1 }, (_, i) => blankRateCheckBoxGroup(i))).error, /up to 20/);
});
