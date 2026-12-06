import assert from "node:assert/strict";
import {normalizeDashboardSummary} from "../lib/client-dashboard-summary.ts";
const row={id:"synthetic"};
const partial=normalizeDashboardSummary({shipments:[row,null],activity:[],exceptions:null});
assert.equal(partial.incomplete,true);
assert.deepEqual(partial.production.shipments,[row]);
assert.deepEqual(partial.production.exceptions,[]);
assert.equal(partial.production.shipmentStats.total,1);
assert.deepEqual(partial.production.ndr,[]);
assert.ok(normalizeDashboardSummary(null).incomplete);
const complete=normalizeDashboardSummary({
  shipments:[row],pickups:[],billing:[row],wallet:[],cod:[],exceptions:[],ndr:[],activity:[row],
  pickup_stats:{open_count:3},shipment_stats:{total:9,delayed:2,statuses:{delivered:4,bad:"unexpected"},providers:{delhivery:9}}
});
assert.equal(complete.incomplete,false);
assert.deepEqual(complete.production.shipmentStats,{total:9,delayed:2,statuses:{delivered:4},providers:{delhivery:9}});
assert.equal(complete.production.pickupStats.openCount,3);
assert.deepEqual(complete.activity,[row]);
console.log("Complete and partial Client dashboard payloads passed");
