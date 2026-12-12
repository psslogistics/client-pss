import assert from "node:assert/strict";
import { test } from "node:test";
import { localBillingRange } from "../lib/date-format.ts";

test("one local IST day maps to the exact UTC interval even across year rollover", () => {
  process.env.TZ = "Asia/Kolkata";
  assert.deepEqual(localBillingRange(1, new Date(2026, 11, 31, 22)), {
    start: "2026-12-31", end: "2026-12-31",
    startAt: "2026-12-30T18:30:00.000Z", endBefore: "2026-12-31T18:30:00.000Z",
  });
});
test("midnight calculation handles a 23-hour daylight saving day", () => {
  process.env.TZ = "America/New_York";
  const range = localBillingRange(1, new Date(2026, 2, 8, 15));
  assert.equal(range.start, "2026-03-08");
  assert.equal(range.startAt, "2026-03-08T05:00:00.000Z");
  assert.equal(range.endBefore, "2026-03-09T04:00:00.000Z");
});
