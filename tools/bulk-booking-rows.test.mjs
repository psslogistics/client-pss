import assert from "node:assert/strict";
import test from "node:test";
import { indexBulkBookingRows } from "../lib/bulk-booking-rows.ts";
const fields = ["from", "to", "description", "dc_number", "weight_kg", "shipment_value", "payment_mode", "cod_amount", "consignee", "to_pincode"];
test("same route and description do not suppress rows with distinct shipment details", () => {
  const base = ["Delhi", "Noida", "Boxes", "", "20", "700", "Prepaid", "", "Client", "201301"];
  const rows = indexBulkBookingRows([fields, base, ...[4, 5, 6, 8, 9].map(i => base.map((c,j) => j === i ? "different" : c))], fields);
  assert.equal(rows.length, 6);
  assert.ok(rows.every(row => row.duplicateOf === undefined));
});
test("an exact repeat is visible and references the first row, without invalidating it", () => {
  const base = ["Delhi", "Noida", "Boxes", "", "20"];
  const rows = indexBulkBookingRows([fields, base, [" ", ""], [" Delhi ", ...base.slice(1), " ", " "]], fields);
  assert.deepEqual(rows.map(({sourceRow,duplicateOf})=>[sourceRow,duplicateOf]), [[2,undefined],[4,2]]);
});
