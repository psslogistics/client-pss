import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../lib/billing-export.ts", import.meta.url), "utf8");
const block = await readFile(new URL("../components/block/billingInvoiceManagement.tsx", import.meta.url), "utf8");
const invoice = await readFile(new URL("../lib/invoice-pdf.ts", import.meta.url), "utf8");
const dates = await readFile(new URL("../lib/billing-date.ts", import.meta.url), "utf8");
const worker = await readFile(process.env.PSS_WORKER_SOURCE || new URL("../../admin-pss/worker/src/index.ts", import.meta.url), "utf8");
const checks = [
  ["linked statement numbering is shared by exports and panel", source.includes("const shipmentInvoiceNumber = statementInvoiceNumber") && block.includes("statementInvoiceNumber(row)")],
  ["legacy and unconfirmed invoice values are not rendered as current invoice numbers", block.includes("isFinanceReviewRecord(row) ? \"Needs finance review\" : statementInvoiceNumber(row)") && block.includes("Unavailable until confirmed")],
  ["billing shipment reference has a client-safe fallback", source.includes("clientShipmentReference(record, \"Pending reference\")") && block.includes("clientShipmentReference(row, \"Pending reference\")")],
  ["consolidated cycle identifiers are stable", source.includes("cycleInvoiceNumber(period.start, period.end)")],
  ["supported export ranges are present", block.includes("[15, 30, 60, 90]")],
  ["billing export is clearly a statement, not a tax invoice", source.includes("CONSOLIDATED BILLING STATEMENT") && source.includes("NOT A TAX INVOICE") && !source.includes("EXAMPLE_INVOICE_")],
  ["invoice contains shipment article fields", ["LR / AWB / Tracking", "Route and consignee", "Boxes / weight", "Charge breakup", "Amount"].every((field) => source.includes(field))],
  ["cancelled records are excluded from totals", source.includes("isExcluded") && source.includes("billedTotal(billable)") && source.includes("!isExcluded(record)")],
  ["PDF and XLSX are delivered together", source.includes("application/zip") && source.includes(".xlsx") && source.includes(".pdf")],
  ["billing dates are local-date safe", source.includes("billingPeriod") && source.includes("indiaBillingRange") && dates.includes("Asia/Kolkata")],
  ["billing cycles are inclusive local days", dates.includes("midnight - (days - 1) * dayMs")],
  ["consolidated PDF shows separate subtotal and taxes", source.includes("const taxTotal") && source.includes("const subtotal") && source.includes('pdf.text(`Rs. ${money(taxTotal)}`')],
  ["invoice amount is rendered in words", source.includes("amountInWords(total)")],
  ["shipment PDF avoids invented legal identity and labels statement accurately", block.includes("billing statement") && invoice.includes("Shipment Billing Statement") && invoice.includes("Billing statement only. This is not a tax invoice.") && !invoice.includes("EXAMPLE_INVOICE_") && !block.includes("EXAMPLE_INVOICE_")],
  ["billing table uses the same saved reference shown in the downloaded statement", block.includes("isFinanceReviewRecord(row) ? \"Needs finance review\" : statementInvoiceNumber(row)") && invoice.includes("const invoiceNumber = statementInvoiceNumber(record)")],
  ["unlinked and unconfirmed finance rows are separated from billed totals", block.includes("reviewCount") && block.includes("isFinanceReviewRecord") && source.includes("shipment_link_status") && source.includes("isFinanceReviewRecord")],
  ["billing export uses one captured local date", block.includes("const now = new Date()") && block.includes("downloadBillingExport(rows, days, now)") && source.includes("billingPeriod(days, now)")],
  ["billing API accepts explicit calendar date bounds", block.includes("start_at: period.startAt") && block.includes("result.applied_range?.start_at") && worker.includes("date(b.created_at) >= date(?)") && worker.includes("julianday(b.created_at) < julianday(?)")],
];

const failed = checks.filter(([, passed]) => !passed).map(([name]) => name);
if (failed.length) throw new Error(`Billing contract checks failed: ${failed.join(", ")}`);
console.log(`Billing contract checks passed (${checks.length} checks).`);
