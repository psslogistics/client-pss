import assert from "node:assert/strict";
import ts from "typescript";
import fs from "node:fs";

const source = fs.readFileSync(new URL("../components/block/shipmentBooking.tsx", import.meta.url), "utf8");
const occurrences = (source.match(/warehouse_id: selectedSavedPickupId \|\| undefined/g) ?? []).length;
if (occurrences < 2) throw new Error("Client booking and pickup payloads must both carry the selected warehouse ID");
if (!source.includes("shipment-${courier.accountId || courier.id}-${selectedSavedPickupId || \"warehouse\"}")) throw new Error("Client shipment idempotency keys must include the selected account and warehouse");
if (!source.includes('"/v1/warehouses?limit=50&offset=0"') || !source.includes("provider_account_id: courier.accountId || undefined")) throw new Error("Bookings load the warehouse directory and keep the selected account");
if (!source.includes("name: pickupPerson.name, phone: pickupPerson.phone")) throw new Error("Bookings must preserve the selected consignor identity");
if (!source.includes("contact_name") || !/contact:\s*\{\s*name:\s*pick\(row\.contact_name,\s*row\.contactName/.test(source)) throw new Error("Saved warehouses must restore the consignor name after reload");
if (!source.includes("origin_state: pickup.state")) throw new Error("Bookings must preserve the consignor state in quotes");
if (!source.includes("row.state") || !/state:\s*pick\(row\.state,\s*parts\.length >= 4 \? parts\[2\]/.test(source)) throw new Error("Saved warehouses must restore the consignor state after reload");
if (!source.includes('title="Consignee"')) throw new Error("Booking must render consignee fields");
if (!source.includes('title="Consignor"')) throw new Error("Booking must render the warehouse-backed consignor fields");
if ((source.match(/onSearchWarehouse={searchSavedAddresses}/g) ?? []).length < 2) throw new Error("Booking must search warehouses for both address fields");
if (source.includes('fetchConsigneeAddresses') || source.includes('consigneeAddressRows')) throw new Error("Booking must not read the deleted saved-consignee address collection");
if (!source.includes('const delhiveryWarehouses =')) throw new Error("Booking must source both address fields from warehouses");
if (!source.includes('selectedSavedConsigneeId')) throw new Error("Booking must retain the selected delivery warehouse identity");
assert.match(source, /setPickupWarehouseSnapshot\(saved\)/, "pin the selected pickup warehouse when searches change");
assert.match(source, /setDeliveryWarehouseSnapshot\(saved\)/, "pin the selected delivery warehouse when searches change");
assert.match(source, /if \(!byId\.has\(warehouse\.id\)\) byId\.set\(warehouse\.id, warehouse\)/, "retain selections by ID without overwriting refreshed records");
assert.match(source, /readExactWarehouse\(pssApi, selectedSavedPickupId, controller\.signal\)/, "verification refreshes the exact retained warehouse ID");
console.log("Client exact warehouse contract passed");


const match = source.match(/const loadWarehouses = useCallback\((async \(signal\?: AbortSignal\) => \{[\s\S]*?\n  \}), \[\]\);/);
assert.ok(match, "read the actual warehouse loader");
const warehouseLoader = ts.transpileModule(`return (${match[1]});`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText;
function makeLoader(fetchWarehouses) {
  const state = { loading: [], errors: [], notices: [], rows: [], paging: { current: null }, more: null };
  const loader = new Function(
    "pssApi", "setWarehousesLoading", "setSavedAddressesError", "setNotice", "setSavedPickups",
    "savedAddressPaging", "setSavedAddressHasMore", "savedAddressRecord", "delhiveryWarehouses",
    "getPssErrorDetails", "window", warehouseLoader,
  )(
    fetchWarehouses, (value) => state.loading.push(value), (value) => state.errors.push(value),
    (value) => state.notices.push(value), (value) => state.rows.push(value), state.paging,
    (value) => { state.more = value; }, (value) => value, (value) => value,
    (error) => ({ message: error.message }), { setTimeout: (callback) => callback() },
  );
  return { loader, state };
}

let calls = 0;
const retry = makeLoader(async () => { calls++; throw new Error("fixture unavailable"); });
await retry.loader();
assert.equal(calls, 3);
assert.deepEqual(retry.state.loading, [true, false], "retry button must re-enable after all attempts fail");
assert.match(retry.state.errors.at(-1), /fixture unavailable/);
const ok = makeLoader(async () => ({ data: [{ id: "mock-warehouse" }], pagination: { has_more: true } }));
await ok.loader();
assert.deepEqual(ok.state.loading, [true, false]);
assert.deepEqual(ok.state.rows, [[{ id: "mock-warehouse" }]]);
assert.equal(ok.state.more, true);

const controller = new AbortController();
const aborted = makeLoader(async (_path, { signal }) => {
  assert.equal(signal, controller.signal);
  controller.abort();
  return { data: [{ id: "must-not-be-rendered" }] };
});
await aborted.loader(controller.signal);
assert.deepEqual(aborted.state.rows, [], "an unmounted booking must not apply the response");
console.log("Client warehouse loading, retries, and cancellation passed");
