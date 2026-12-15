import assert from "node:assert/strict";
import { test } from "node:test";
import { unzipSync, strFromU8 } from "fflate";
import { PDFDocument } from "pdf-lib";
import { downloadBillingExport } from "../lib/billing-export.ts";

test("billing ZIP reconciles valid and excluded rows, AWB references, credits and the statement date", async () => {
  const shared = { status: "paid", linked_shipment_id: "fixture-link", shipment_link_status: "linked", created_at: "2026-12-03T12:00:00.000Z" };
  const rows = [
    { ...shared, id: "a", invoice_number: "INV-SAVED-42", master_awb: "AWB-42", amount: 0.1, line_items: [
      { code: "freight", label: "Freight", amount: 100 }, { code: "gst", label: "GST", amount: 18 },
      { code: "weight_reconciliation_credit", label: "Weight credit", amount: -117.9 },
    ] },
    { ...shared, id: "b", lr_number: "LR-17", amount: 0.2 },
    { ...shared, id: "void", lr_number: "VOID-99", status: "void", amount: 999 },
    { ...shared, id: "review", amount: 55, linked_shipment_id: null, shipment_link_status: "unlinked" },
  ];
  process.env.TZ = "Asia/Kolkata";
  const oldDocument = globalThis.document;
  const oldWindow = globalThis.window;
  let element;
  globalThis.document = { createElement: () => (element = { click() { this.clicked = true; } }) };
  globalThis.window = { setTimeout() {} };
  try {
    downloadBillingExport(rows, 30, new Date(2026, 11, 10, 0, 7));
    assert.equal(element.download, "PSS-Billing-2026-11-11-to-2026-12-10.zip");
    assert.ok(element.clicked);
    const zip = unzipSync(new Uint8Array(await (await fetch(element.href)).arrayBuffer()));
    const stem = "PSS-BILL-2026-11-11-to-2026-12-10";
    const workbook = unzipSync(zip[stem + ".xlsx"]);
    const summary = strFromU8(workbook["xl/worksheets/sheet1.xml"]);
    const details = strFromU8(workbook["xl/worksheets/sheet2.xml"]);
    assert.match(summary, /r="B3"[^>]*>.*?2026-12-10/);
    assert.match(summary, /r="B7"[^>]*><v>0\.3<\/v>/);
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
    assert.doesNotMatch(pdfText, /VOID-99/);
    assert.match(pdfText, /Excluded records: 2/);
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
