import assert from "node:assert/strict";
import { test } from "node:test";
import { unzipSync, strFromU8 } from "fflate";
import { PDFDocument } from "pdf-lib";
import { createInvoicePdf } from "../lib/invoice-pdf.ts";
import { billingDateKey, indiaBillingRange } from "../lib/billing-date.ts";
import { downloadBillingExport } from "../lib/billing-export.ts";

test("billing ZIP reconciles valid and excluded rows, AWB references, credits and the statement date", async () => {
  const shared = { status: "paid", linked_shipment_id: "fixture-link", shipment_link_status: "linked", created_at: "2026-12-09T18:31:00.000Z" };
  const rows = [
    { ...shared, id: "a", total_weight_kg: 3, pricing: { chargeableWeightKg: 36 }, chargeable_weight_kg: 60, invoice_number: "INV-SAVED-42", master_awb: "AWB-42", amount: 0.1, line_items: [
      { code: "freight", label: "Freight", amount: 100 }, { code: "gst", label: "GST", amount: 18 },
      { code: "weight_reconciliation_credit", label: "Weight credit", amount: -117.9 },
    ] },
    { ...shared, id: "b", total_weight_kg: 3, lr_number: "LR-17", amount: 0.2 },
    { ...shared, id: "void", lr_number: "VOID-99", status: "void", amount: 999 },
    { ...shared, id: "review", amount: 55, linked_shipment_id: null, shipment_link_status: "unlinked" },
  ];
  process.env.TZ = "America/Los_Angeles";
  const oldDocument = globalThis.document;
  const oldWindow = globalThis.window;
  let element;
  globalThis.document = { createElement: () => (element = { click() { this.clicked = true; } }) };
  globalThis.window = { setTimeout() {} };
  try {
    downloadBillingExport(rows, 30, new Date("2026-12-09T18:37:00Z"));
    assert.equal(element.download, "PSS-Billing-2026-11-11-to-2026-12-10.zip");
    assert.ok(element.clicked);
    const zip = unzipSync(new Uint8Array(await (await fetch(element.href)).arrayBuffer()));
    const stem = "PSS-BILL-2026-11-11-to-2026-12-10";
    const workbook = unzipSync(zip[stem + ".xlsx"]);
    const summary = strFromU8(workbook["xl/worksheets/sheet1.xml"]);
    const details = strFromU8(workbook["xl/worksheets/sheet2.xml"]);
    assert.match(summary, /r="B3"[^>]*>.*?2026-12-10/);
    assert.match(summary, /r="B7"[^>]*><v>0\.3<\/v>/);
    assert.match(details, /r="M2" s="2"><v>3<\/v>/);
    assert.match(details, /Recorded chargeable weight \(kg\)/);
    assert.match(details, /r="N2" s="2"><v>60<\/v>/);
    assert.match(details, /r="M3" s="2"><v>3<\/v>/);
    assert.doesNotMatch(details, /r="N3"/);
    assert.match(details, /r="Q2" s="4"><v>46366<\/v>/);
    assert.match(details, /r="D2"[^>]*>.*?AWB-42/);
    assert.match(details, /r="A2"[^>]*>.*?INV-SAVED-42/);
    assert.match(details, /r="Y4"[^>]*>.*?Excluded/);
    assert.match(details, /r="Y5"[^>]*>.*?Excluded/);
    const pdfBytes = zip[stem + ".pdf"];
    const pdf = await PDFDocument.load(pdfBytes);
    assert.equal(pdf.getPageCount(), 1);
    const pdfText = Buffer.from(pdfBytes).toString("latin1");
    assert.match(pdfText, /INV-SAVED-42/);
    assert.match(pdfText, /AWB-42/);
    assert.match(pdfText, /\(Declared:\)[\s\S]{0,120}\(3 kg\)/);
    assert.match(pdfText, /\(Recorded\)[\s\S]{0,120}\(chargeable:\)[\s\S]{0,120}\(60 kg\)/);
    assert.doesNotMatch(pdfText, /VOID-99/);
    assert.match(pdfText, /Excluded records: 2/);
    assert.match(pdfText, /Billing date: 10-12-2026/);
    assert.match(pdfText, /Statement date: 10-12-2026/);
    assert.match(pdfText, /Rs\. -117\.90/);
    assert.match(pdfText, /Grand total/);
    assert.match(pdfText, /Rs\. 0\.30/);
  } finally {
    if (element?.href) URL.revokeObjectURL(element.href);
    globalThis.document = oldDocument;
    globalThis.window = oldWindow;
  }
});

test("statement preserves history without payment details when void or canceled", () => {
  for (const status of ["void", "Voided", "cancelled", "Canceled", "paid"]) {
    const { doc } = createInvoicePdf({id:"fixture", status, amount:123.45, created_at:"2026-12-09 18:31:00", bank_name:"Fixture bank", bank_account_number:"999876"});
    const pdf = doc.output();
    assert.match(pdf, /Statement date: 10-12-2026/);
    assert.match(pdf, /123\.45/);
    if (status === "paid") {
      assert.match(pdf, /999876/);
      assert.doesNotMatch(pdf, /VOID - NOT PAYABLE/);
    } else {
      assert.match(pdf, /VOID - NOT PAYABLE/);
      assert.match(pdf, /Historical total/);
      assert.doesNotMatch(pdf, /Fixture bank|999876|Payment details|Amount chargeable/);
    }
  }
});

test("India calendar handles date-only, explicit offsets and year boundary", () => {
  assert.equal(billingDateKey("2026-12-10"), "2026-12-10");
  assert.equal(billingDateKey("2026-12-09T10:31:00-08:00"), "2026-12-10");
  assert.equal(billingDateKey("2026-12-09T18:29:59Z"), "2026-12-09");
  assert.equal(billingDateKey("2026-02-30"), null);
  assert.deepEqual(indiaBillingRange(2, new Date("2026-12-31T18:30:00Z")), {start:"2026-12-31",end:"2027-01-01",startAt:"2026-12-30T18:30:00.000Z",endBefore:"2027-01-01T18:30:00.000Z"});
});
