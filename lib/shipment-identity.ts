const stored = (value: unknown): string => typeof value === "string" ? value.trim() : "";

export function clientShipmentIdentity(row: Record<string, unknown>) {
  const id = stored(row.id);
  const pss = stored(row.pss_reference);
  const lr = stored(row.lr_number);
  const awb = stored(row.master_awb) || stored(row.provider_awb);
  const order = stored(row.order_id);
  // A legacy import stored a generated INV-{LR} as order_id. No inferred
  // invoice_number is trusted: that field can also contain an order fallback.
  const isGeneratedOrder = !!lr && order.toLowerCase() === `inv-${lr}`.toLowerCase();
  const invoice = stored(row.submitted_invoice_reference) || stored(row.invoice_reference);
  const display = pss || (isGeneratedOrder ? "" : order) || id;
  const displayLabel = pss ? "PSS reference" : order && !isGeneratedOrder ? "Order reference" : "Internal shipment ID";
  const lookup = [id, pss, lr, awb, order, invoice, stored(row.invoice_number), stored(row.tracking_number), stored(row.provider_reference), id ? `PSS-${id.slice(0, 8)}` : ""].filter(Boolean);
  return { pss, order: isGeneratedOrder ? "" : order, invoice, display, displayLabel, lookup };
}
