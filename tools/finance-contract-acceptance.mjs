import assert from "node:assert/strict";
import { billingTotals, codTotals, latestPostedWalletBalance, postedWalletBalance, walletTotals } from "../lib/finance-contract.ts";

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
const pending = { client_id: "a", status: "pending", balance_after: 0 };
const approved = { client_id: "a", status: "approved", balance_after: 780.25 };
assert.equal(latestPostedWalletBalance([pending, { ...pending, status: "failed", balance_after: null }, approved]), 780.25);
assert.equal(latestPostedWalletBalance([pending]), null);
assert.equal(latestPostedWalletBalance([{ ...approved, balance_after: null }, approved]), null);
assert.equal(latestPostedWalletBalance([{ ...approved, balance_after: 0 }, approved]), 0);
assert.equal(latestPostedWalletBalance([{ ...approved, balance_after: -10 }, approved]), -10);
assert.equal(latestPostedWalletBalance([{ ...approved, balance_after: Infinity }, approved]), null);
assert.equal(latestPostedWalletBalance([approved, { ...pending, client_id: "b" }]), null);
assert.equal(postedWalletBalance(pending), null);
assert.equal(postedWalletBalance(approved), 780.25);
console.log("Finance contract checks passed (13 checks).");
