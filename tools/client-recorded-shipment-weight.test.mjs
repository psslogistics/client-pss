import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { positiveRecordedKg, recordedChargeableWeightKg, recordedWeightLabel, shipmentWeightRecord } from "../lib/recorded-shipment-weight.ts";
import { createInvoicePdf } from "../lib/invoice-pdf.ts";

test("recorded weights do not invent a pricing minimum or replace declared weights", async () => {
  assert.deepEqual(shipmentWeightRecord({ total_weight_kg: 3 }),{declaredKg:3,overrideKg:null});
  assert.deepEqual(shipmentWeightRecord({ total_weight_kg: "3",weight_override_kg: 42 }),{declaredKg:3,overrideKg:42});
  for(const v of [null, undefined, "", 0, "0", false, [], Infinity,"invalid",-2]) {
    assert.equal(positiveRecordedKg(v),null);
    assert.equal(recordedWeightLabel(v), "Not recorded");
  }
  for (const file of ["allShipments","shipmentTracking","delhiveryTrackingPane","weightReconciliationWorkspace"]) {
    const src=await readFile(new URL(`../components/block/${file}.tsx`,import.meta.url),"utf8");
    assert.match(src,/recordedWeightLabel\(/);
    assert.doesNotMatch(src,/Math\.max\(20|greater of 20 kg/);
  }
});

test("actual PDF distinguishes 3kg booked from 20kg recorded in pricing snapshot", () => {
  const base={id:"fixture",status:"paid",amount:350,weight_kg:3,pieces:1,created_at:"2026-12-20"};
  const b2c=createInvoicePdf(base).doc.output();
  assert.match(b2c,/1 \/ 3 kg/);
  assert.doesNotMatch(b2c,/Recorded chargeable weight:/);
  const b2b=createInvoicePdf({...base,pricing:{chargeableWeightKg:20}}).doc.output();
  assert.match(b2b,/1 \/ 3 kg/);
  assert.match(b2b,/Recorded chargeable weight: 20 kg/);
  assert.match(b2b,/350\.00/);
});

test("current 60 kg replaces an older 36 kg breakdown weight without changing declared weight or amount", () => {
  const base = { id:"fixture", status:"paid", amount:635, weight_kg:3, pricing:{chargeableWeightKg:36}, created_at:"2026-12-22" };
  assert.equal(recordedChargeableWeightKg(base),36);
  assert.equal(recordedChargeableWeightKg({...base, chargeable_weight_kg:"60"}),60);
  assert.equal(recordedChargeableWeightKg({chargeable_weight_kg:0}),null);
  for(const [record, kg] of [[base,36],[{...base,chargeable_weight_kg:60},60]]) {
    const pdf=createInvoicePdf(record).doc.output();
    assert.match(pdf,/1 \/ 3 kg/);
    assert.match(pdf,new RegExp(`Recorded chargeable weight: ${kg} kg`));
    assert.match(pdf,/635\.00/);
    if (kg===60) assert.doesNotMatch(pdf,/36 kg/);
  }
});
