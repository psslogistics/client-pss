import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(new URL("../components/block/shipmentBooking.tsx", import.meta.url), "utf8");

test("single booking cannot substitute a Delivery Challan number for an invoice", () => {
  assert.match(source, /const documentReference = invoiceNumber\.trim\(\);/);
  assert.doesNotMatch(source, /documentMode/);
  assert.match(source, /invoice_reference: documentReference,\s*invoice_number: documentReference/);
  assert.match(source, /invoice_number: documentReference \};/);
  assert.match(source, /if \(documentReference\.length > 25\)/);
});

test("review still requires an attached invoice and its valid number", () => {
  const submit = source.slice(source.indexOf("const submit ="), source.indexOf("const parseBulkFile ="));
  assert.match(submit, /if \(!invoices\.length\)[\s\S]*?setInvoicePromptOpen\(true\);[\s\S]*?return;/);
  assert.match(submit, /if \(!invoiceNumber\.trim\(\) \|\| invoiceNumber\.trim\(\)\.length > 25\)/);
  assert.match(source, /Downloads a separate PDF\. It does not replace the invoice or its number\./);
});

test("the single-booking error shows the support reference, not raw provider details", () => {
  assert.match(source, /Support reference: \$\{bookingDiagnostic\.requestId\}/);
  assert.doesNotMatch(source, /\{bookingDiagnostic\.technicalMessage\}/);
});
