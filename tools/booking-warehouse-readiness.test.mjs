import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import {
  distinctWarehouseIds, hasVerifiedDelhiveryWarehouse, pickupWarehouseBlock, readExactWarehouse,
  warehouseBookingHref, warehouseManagementHref,
} from "../lib/booking-warehouse.ts";

const pickup = { line: "12 Fixture Lane", city: "Noida", state: "Uttar Pradesh", pincode: "201301", country: "India" };
const pickupPerson = { name: "Fixture Contact", phone: "9876501234", email: "" };
const origin = { ...pickup, ...pickupPerson };

const src = readFileSync(new URL("../components/block/shipmentBooking.tsx", import.meta.url), "utf8");
const projection = src.slice(src.indexOf("const cleanSavedAddressLine ="), src.indexOf("// Preserve separate provider facilities"));
assert.ok(projection.includes("const savedAddressRecord ="));
const savedAddressRecord = new Function(ts.transpileModule(projection + "\nreturn savedAddressRecord;", {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText)();
const block = (row, accountId) => {
  const display = savedAddressRecord(row);
  return pickupWarehouseBlock(row, accountId, origin, { ...display.address, name: display.contact.name, phone: display.contact.phone });
};
const active = {
  id: "test-warehouse", name: "Fixture Facility", provider: "delhivery", provider_account_id: "account-b2b",
  provider_status: "active", provider_reference: "fixture-reference", provider_name: "Fixture Delhivery Facility",
  address: pickup.line, city: pickup.city, state: pickup.state, pincode: pickup.pincode,
  contact_name: pickupPerson.name, contact: "+91 9876501234",
};

test("same-address different warehouse IDs stay available while exact-ID paging duplicates collapse", () => {
  const another = { ...active, id: "other-facility", provider_account_id: "other-account" };
  const refreshed = { ...active, provider_status: "pending" };
  assert.deepEqual(distinctWarehouseIds([active, another, refreshed]), [refreshed, another]);
});

test("exact warehouse GET is uncached, encoded and never substitutes a neighboring fixture", async () => {
  const signal = new AbortController().signal;
  const id = "fixture warehouse/+";
  const result = await readExactWarehouse(async (path, init) => {
    assert.equal(path, "/v1/warehouses/fixture%20warehouse%2F%2B");
    assert.equal(init.cache, "no-store");
    assert.equal(init.signal, signal);
    return { data: { ...active, id } };
  }, id, signal);
  assert.equal(result.id, id);
  assert.equal(await readExactWarehouse(async () => ({ data: active }), "some-other-id"), null);
  assert.equal(warehouseManagementHref(id), "/dashboard/warehouseManagement?warehouse_id=fixture%20warehouse%2F%2B");
  assert.equal(warehouseBookingHref(id), "/dashboard/shipmentBooking?pickup_location_id=fixture%20warehouse%2F%2B");
});

test("provider-ready requires active Delhivery, reference and facility name; old invoices are not involved", () => {
  for (const variation of [
    { provider: "trackon" }, { provider_status: "pending" }, { provider_status: "failed" },
    { provider_reference: " " }, { provider_name: null },
  ]) {
    assert.equal(hasVerifiedDelhiveryWarehouse({ ...active, ...variation }), false);
    assert.equal(block({ ...active, ...variation }, "account-b2b"), "unverified");
  }
  assert.equal(block(active, "other-account"), "account");
  assert.equal(block({ ...active, provider_account_id: null }, "account-b2b"), null);
  assert.equal(block(active, "account-b2b"), null);
  assert.equal(block({ ...active, contact: "9876501235" }, "account-b2b"), "changed");
  assert.equal(block({ ...active, pincode: "201302" }, "account-b2b"), "changed");
});

const handler = src.slice(src.indexOf("  const confirmSingle ="), src.indexOf("  const postBulkBooking ="));
assert.ok(handler.startsWith("  const confirmSingle ="));
const compiled = ts.transpileModule(handler + "\nreturn confirmSingle;", { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

function fixture(read) {
  const calls = [];
  const notices = [];
  const selection = [];
  const phases = [];
  const lock = { current: false };
  const check = { current: null };
  const prepared = { key: "invoice-key", name: "fixture.pdf", content_type: "application/pdf", body_base64: "JVBERi0xLjQK" };
  const captureNotice = value => notices.push(value);
  const noop = () => undefined;
  const courier = { id: "account-b2b", accountId: "account-b2b", provider: "delhivery" };
  const context = {
    workspaceActive: { current: true }, singleSubmitInFlight: lock, warehouseCheckInFlight: check, warehouses: [],
    singleSubmitting: false, selectedCourier: courier.id, kycStatus: { approved: true }, couriers: [courier],
    selectedSavedPickupId: active.id, selectedSavedConsigneeId: "fixture-destination", setWarehouseCheckNotice: captureNotice,
    setBookingNotice: captureNotice, setBookingDiagnostic: noop, setSingleSubmitting: noop, setBookingPhase: value => phases.push(value),
    setSelectedSavedPickupId: value => selection.push(value), setPickupWarehouseSnapshot: noop, setSavedPickups: noop,
    readExactWarehouse, pickupWarehouseBlock, savedAddressRecord,
    pssApi: async (path, init = {}) => {
      calls.push({ path, init });
      if (path.startsWith("/v1/warehouses/")) return read();
      if (path === "/v1/shipments") return { data: { id: "fixture-shipment", lr_number: "fixture-lr" } };
      throw new Error("Unexpected request");
    },
    pickup, pickupPerson, delivery: { ...pickup, pincode: "201302" }, deliveryPerson: pickupPerson,
    singleAttemptId: "", setSingleAttemptId: noop, shipmentDetails: { weight: "20", value: "1000", description: "Fixture", pieces: "1" },
    dc: { value: "0" }, boxDimensions: [{ length: "1", width: "1", height: "1", boxCount: "1" }],
    invoiceNumber: "INV001", orderId: "ORD001", preparedInvoices: [prepared], invoices: [{ name: "fixture.pdf" }], invoiceFileKey: () => prepared.key,
    paymentMode: "Prepaid", reviewQuote: { quote_id: "fixture-quote" }, appointmentDelivery: false,
    deliveryService: "", riskType: "owner", codAmount: "", ewayBillNumber: "", ewayBill: null,
    setBookingAmount: noop, setSingleProviderPending: noop, setSingleCompleted: noop,
    getPssErrorDetails: error => ({ category: "network", message: error.message, technicalMessage: error.message }),
    window: { setTimeout: fn => fn() },
  };
  return { confirm: new Function(...Object.keys(context), compiled)(...Object.values(context)), calls, notices, phases, selection, lock };
}

test("actual Confirm checks the exact live row, never the stale directory, and posts one reviewed booking", async () => {
  let deliver;
  const reader = new Promise(resolve => { deliver = resolve; });
  const current = fixture(() => reader);
  const first = current.confirm();
  await current.confirm();
  assert.equal(current.calls.length, 1);
  assert.equal(current.calls[0].path, "/v1/warehouses/test-warehouse");
  assert.equal(current.calls[0].init.cache, "no-store");
  deliver({ data: active });
  await first;
  assert.equal(current.calls.length, 2);
  const posted = JSON.parse(current.calls[1].init.body);
  assert.equal(posted.warehouse_id, active.id);
  assert.equal(posted.destination_warehouse_id, "fixture-destination");
  assert.equal(posted.provider_account_id, "account-b2b");
  assert.equal(posted.pricing_quote_id, "fixture-quote");
  assert.equal(posted.origin_address.line, pickup.line);
  assert.equal(current.lock.current, false);
});

test("actual Confirm never submits an unverified, mismatched, renamed-origin, or unreadable warehouse", async () => {
  const checks = [
    [async () => ({ data: { ...active, provider_status: "pending" } }), /has not verified/],
    [async () => ({ data: { ...active, provider_account_id: "other-verified-account" } }), /different Delhivery account/],
    [async () => ({ data: { ...active, address: "Different Fixture Lane" } }), /changed since review/],
    [async () => ({ data: { ...active, id: "wrong" } }), /no longer available/],
    [async () => { throw new Error("fixture network"); }, /No booking was submitted/],
  ];
  for (const [reader, expected] of checks) {
    const current = fixture(reader);
    await current.confirm();
    assert.equal(current.calls.length, 1);
    assert.equal(current.lock.current, false);
    assert.match(current.notices.at(-1), expected);
    if (String(expected).includes("changed")) assert.deepEqual(current.selection, [""]);
  }
});

test("a status refresh on the same review corrects a provider verification completed in another tab", async () => {
  let latest = { ...active, provider_status: "pending" };
  const current = fixture(async () => ({ data: latest }));
  await current.confirm();
  assert.equal(current.calls.length, 1);
  latest = active;
  await current.confirm();
  assert.deepEqual(current.calls.map(call => call.path), ["/v1/warehouses/test-warehouse", "/v1/warehouses/test-warehouse", "/v1/shipments"]);
});

test("actual Confirm compares the same legacy pickup projection without rewriting the posted origin", async () => {
  const legacy = {
    ...active, address: ", 9876501234, 12 Fixture Lane", city: null, state: null,
    pincode: null, contact_name: null, name: "Fixture Contact · Noida · Uttar Pradesh · 201301",
  };
  const current = fixture(async () => ({ data: legacy }));
  await current.confirm();
  assert.deepEqual(current.calls.map(call => call.path), ["/v1/warehouses/test-warehouse", "/v1/shipments"]);
  const posted = JSON.parse(current.calls[1].init.body);
  assert.deepEqual(posted.origin_address, { ...pickup, name: pickupPerson.name, phone: pickupPerson.phone });
  assert.deepEqual(current.selection, []);
});
