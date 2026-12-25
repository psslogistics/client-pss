import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {isAwaitingProviderWeight,parseWeightTimestamp} from "../lib/weight-reconciliation-status.ts";
test("only records actually awaiting their provider weight contribute to pending count",()=>{
 const measured=Array.from({length:63},()=>({status:"measured",provider_weight_received_at:"2026-11-02 12:00:00"}));
 const blocked=Array.from({length:20},()=>({status:"pending",blocked:true}));
 const rows=[...measured,...blocked,{status:"pending"}];
 assert.equal(rows.filter(row=>isAwaitingProviderWeight(row,row.blocked===true)).length,1);
 assert.equal(isAwaitingProviderWeight({status:"resolved"},false),false);
 assert.equal(isAwaitingProviderWeight({status:"measured"},false),false);
 assert.equal(isAwaitingProviderWeight({status:"pending",provider_weight_received_at:"2026-11-02 12:00:00"},false),false);
 assert.equal(isAwaitingProviderWeight({status:"pending"},true),false);
});
test("deadline parser supports SQL UTC and ISO offsets, rejects invalid dates",()=>{
 assert.equal(parseWeightTimestamp("2026-11-02 12:00:00").toISOString(),"2026-11-02T12:00:00.000Z");
 assert.equal(parseWeightTimestamp("2026-11-02T12:00:00Z").toISOString(),"2026-11-02T12:00:00.000Z");
 assert.equal(parseWeightTimestamp("2026-11-02T17:30:00+05:30").toISOString(),"2026-11-02T12:00:00.000Z");
 assert.equal(parseWeightTimestamp("bad"),null);
 assert.equal(parseWeightTimestamp(undefined),null);
});
test("the actual client workspace uses the pending classification and recorded deadline",()=>{
 const source=readFileSync(new URL("../components/block/weightReconciliationWorkspace.tsx",import.meta.url),"utf8");
 assert.match(source,/isAwaitingProviderWeight\(row, bookingUnresolved\(row\)\)/);
 assert.match(source,/refreshing or updating a weight does not extend it/);
 assert.match(source,/const deadlineOf = .*client_dispute_deadline_at \|\| row.ticket_deadline_at/);
});
