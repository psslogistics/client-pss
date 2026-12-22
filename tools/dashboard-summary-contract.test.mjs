import assert from "node:assert/strict";
import {normalizeDashboardSummary,dashboardRelativeTime} from "../lib/client-dashboard-summary.ts";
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


const now=Date.parse("2026-12-22T15:00:00Z");
assert.equal(dashboardRelativeTime("2026-12-22 14:30:00",now),"30m ago");
assert.equal(dashboardRelativeTime("2026-12-22T20:00:00+05:30",now),"30m ago");
assert.equal(dashboardRelativeTime("2026-12-22T14:30:00Z",now),"30m ago");
assert.equal(dashboardRelativeTime("2026-11-20 15:00:00",now),"32d ago");
assert.equal(dashboardRelativeTime("invalid",now),"Time unavailable");
assert.equal(dashboardRelativeTime("2026-12-22 15:05:00",now),"Future timestamp");
assert.equal(dashboardRelativeTime("2026-12-22 15:00:00",now),"Just now");
const {readFile}=await import("node:fs/promises");
const ui=await readFile(new URL("../components/block/dashboard.tsx",import.meta.url),"utf8");
assert.match(ui,/Latest 12 events/);
assert.match(ui,/activity\.slice\(0, 12\)/);
assert.doesNotMatch(ui,/Last 72 hours/);
console.log("Dashboard latest-events label and UTC relative time passed.");
