import assert from "node:assert/strict";
import test from "node:test";
import { indexBulkBookingRows, parseBulkBoxGroups } from "../lib/bulk-booking-rows.ts";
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


test("mixed dimensions use exact quantities, support decimals and maintain legacy single-size compatibility", () => {
  assert.deepEqual(parseBulkBoxGroups("10x10x10x2; 20.5 × 30 × 40 × 1", ["", "", ""], 3), { dimensions: [{length:10,width:10,height:10,quantity:2},{length:20.5,width:30,height:40,quantity:1}] });
  assert.deepEqual(parseBulkBoxGroups("", ["10", "20", "30"], 2), { dimensions: [{length:10,width:20,height:30,quantity:2}] });
  assert.deepEqual(parseBulkBoxGroups("", ["", "", ""], 5), { dimensions: [] });
});
test("mixed box counts, conflicting columns, invalid values, and duplicate header fail closed", () => {
  for (const groups of ["10x10x10x2", "10x10x10x1.5", "10x0x10x3", "1e6x10x10x3", "10x10x10x3;", "10x10x10", "NaNx10x10x3"]) assert.ok(parseBulkBoxGroups(groups, ["", "", ""], 3).error);
  assert.ok(parseBulkBoxGroups("10x10x10x3", ["1", "2", "3"], 3).error);
  assert.throws(()=>indexBulkBookingRows([["from","from"],["Delhi","Noida"]], ["from"]),/repeats the from column/);
});
