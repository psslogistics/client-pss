import assert from "node:assert/strict";
import { billingTotals, codTotals, walletTotals } from "../lib/finance-contract.ts";

const totals = walletTotals([
  { type: "credit", amount: 1000, status: "posted" },
  { type: "debit", amount: 250, status: "posted" },
  { type: "debit", amount: 75, status: "pending" },
  { type: "refund", amount: 50, status: "reversed" },
  { type: "credit", amount: 500, status: "pending" },
  { type: "charge", amount: 25, status: "failed" },
  { type: "credit", amount: 30, status: "approved", reference: "REVERSAL-fixture" },
]);
assert.deepEqual(totals, { credits: 1030, debits: 250, pending: 575, reversed: 80 });
assert.equal(totals.credits - totals.debits, 780);
const billing = billingTotals([
  { amount: 1000, status: "paid" },
  { amount: 250, status: "pending" },
  { amount: 99, status: "cancelled" },
  { amount: 458, status: "paid", shipment_link_status: "unlinked" },
]);
assert.deepEqual(billing, { total: 1250, pendingAmount: 250, paidAmount: 1000, billableCount: 2, pendingCount: 1, reviewAmount: 458, reviewCount: 1, excludedCount: 2 });
const cod = codTotals([
  { amount: 500, status: "pending" },
  { amount: 700, status: "paid" },
  { amount: 100, status: "failed" },
]);
assert.deepEqual(cod, { total: 1300, pendingAmount: 500, paidAmount: 700, failedAmount: 100, exposure: 500 });
console.log("Finance contract checks passed (4 checks).");
