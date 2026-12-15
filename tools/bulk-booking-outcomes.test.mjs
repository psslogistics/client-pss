import assert from "node:assert/strict";
import test from "node:test";
import { bulkBookingConfirmation, mergeBulkBookingRetries, runBulkBookingRows, summarizeBulkBookings } from "../lib/bulk-booking-outcomes.ts";

test("an accepted row without an LR/AWB remains pending", () => {
  assert.equal(bulkBookingConfirmation({ lr_number: " " }), "pending");
  assert.equal(bulkBookingConfirmation({ master_awb: "AWB-23" }), "confirmed");
});

test("retry updates only unresolved rows and preserves the original request", () => {
  const attempt = { key: "batch-row-4-shipment", body: '{"pricing_quote_id":"saved","payment_mode":"COD"}' };
  const rows = [
    { sourceRow: 2, status: "confirmed" },
    { sourceRow: 3, status: "pending" },
    { sourceRow: 4, status: "failed", message: "Timeout", retry: attempt },
    { sourceRow: 5, status: "failed", message: "Rate changed. Requote." },
  ];
  assert.deepEqual(summarizeBulkBookings(rows), { confirmed: 1, pending: 1, failed: 2, retryable: 1 });
  const retried = mergeBulkBookingRetries(rows, [
    { sourceRow: 2, status: "failed", message: "Must not replace" },
    { sourceRow: 3, status: "failed", message: "Must not replace" },
    { sourceRow: 4, status: "confirmed" },
    { sourceRow: 5, status: "confirmed" },
  ]);
  assert.deepEqual(summarizeBulkBookings(retried), { confirmed: 2, pending: 1, failed: 1, retryable: 0 });
  assert.equal(rows[2].retry, attempt);
  assert.equal(retried[3], rows[3]);
});

test("large batches preserve row order and limit simultaneous carrier calls", async () => {
  let active = 0;
  let max = 0;
  const result = await runBulkBookingRows([1, 2, 3, 4, 5, 6, 7], async (row) => {
    max = Math.max(max, ++active);
    await Promise.resolve();
    active -= 1;
    return row;
  });
  assert.deepEqual(result, [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(max, 3);
});
