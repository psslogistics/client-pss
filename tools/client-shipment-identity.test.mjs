import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { clientShipmentIdentity } from "../lib/shipment-identity.ts";

test("pending shipment uses only persisted reference labels and keeps old lookup links", () => {
  const pending=clientShipmentIdentity({id:"abcdefgh-1234", order_id:"ORDER-FJ-9", invoice_number:"ORDER-FJ-9"});
  assert.equal(pending.invoice,"");
  assert.equal(pending.pss,"");
  assert.equal(pending.display,"ORDER-FJ-9");
  assert.equal(pending.displayLabel,"Order reference");
  assert.ok(pending.lookup.includes("PSS-abcdefgh"));
  assert.equal(clientShipmentIdentity({id:"abcdefgh-1234"}).displayLabel,"Internal shipment ID");
});

test("client-supplied INV values remain valid; courier-generated aliases never become submitted invoices", () => {
  const row={id:"abcdefg",pss_reference:"PS-ACTUAL",lr_number:"123456",order_id:"INV-123456",invoice_number:"INV-123456"};
  const legacy=clientShipmentIdentity(row);
  assert.equal(legacy.order,"");
  assert.equal(legacy.invoice,"");
  assert.equal(legacy.display,"PS-ACTUAL");
  assert.equal(legacy.displayLabel,"PSS reference");
  assert.ok(legacy.lookup.includes("INV-123456"));
  assert.ok(legacy.lookup.includes("123456"));
  assert.equal(clientShipmentIdentity({...row, invoice_reference:"INV-123456"}).invoice,"INV-123456");
  assert.equal(clientShipmentIdentity({...row, submitted_invoice_reference:"FJ-INVOICE-42"}).invoice,"FJ-INVOICE-42");
});

test("Tracking surfaces use identity mapper and column labels rather than synthesizing invoice data", async () => {
  for (const name of ["shipmentTracking","delhiveryTrackingPane","allShipments"]) {
    const source=await readFile(new URL(`../components/block/${name}.tsx`,import.meta.url),"utf8");
    assert.match(source,/clientShipmentIdentity\(row\)/);
    assert.doesNotMatch(source,/invoiceNumberForLr\(/);
  }
  const tracking=await readFile(new URL("../components/block/shipmentTracking.tsx",import.meta.url),"utf8");
  assert.match(tracking,/"Client order reference", "Submitted invoice reference"/);
  assert.match(tracking,/"PSS reference", "Courier reference", "Reference type"/);
});
