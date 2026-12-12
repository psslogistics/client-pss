import assert from "node:assert/strict";
import test from "node:test";
import { parseBulkBookingCsv } from "../lib/bulk-booking-csv.ts";

test("Excel CSV with BOM, commas, escaped quotes, multiline address and empty fields", () => {
  assert.deepEqual(parseBulkBookingCsv('\uFEFFfrom,to,description,optional\r\n"Delhi, Gate ""A""","Noida\r\nWarehouse 2",books,\r\n'), [
    ["from", "to", "description", "optional"], ['Delhi, Gate "A"', "Noida\r\nWarehouse 2", "books", ""],
  ]);
});
test("plain lines and missing optional columns stay compatible", () => {
  assert.deepEqual(parseBulkBookingCsv("from,to,optional\nDelhi,Noida"), [["from", "to", "optional"], ["Delhi", "Noida"]]);
  assert.deepEqual(parseBulkBookingCsv(""), []);
});
test("invalid quoting and extra values fail validation", () => {
  for (const csv of ['a,b\n"unclosed,b', 'a,b\n"quoted"x,z', 'a,b\nx"unquoted,z', 'a,b\nDelhi,Gate,Noida']) {
    assert.throws(() => parseBulkBookingCsv(csv), /CSV row 2/);
  }
});
