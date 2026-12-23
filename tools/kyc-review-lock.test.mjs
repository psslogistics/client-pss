import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
const source=readFileSync(new URL("../components/block/clientKycForm.tsx",import.meta.url),"utf8");
test("editable states match server workflow; approved, pending and suspended identity is locked",()=>{
 const expr=source.match(/const canEditKycStatus = \(status: KycStatus \| undefined\) => ([^;]+);/)[1];
 const allowed=new Function("status","return "+expr);
 for(const status of ["not_started","draft","needs_changes","rejected"])assert.equal(allowed(status),true);
 for(const status of ["approved","submitted","under_review","suspended",undefined])assert.equal(allowed(status),false);
 assert.match(source,/disabled=\{!editable \|\| saving\}/);
 assert.match(source,/disabled=\{saving \|\| !complete \|\| !editable\}/);
 assert.match(source,/Ask Super Admin to request changes/);
});
test("KYC save, upload and submit require matching returned state, never optimistic success",()=>{
 assert.match(source,/\.update\(fields\)\.eq\("client_id", profile.client_id\)\.select\(profileColumns\)\.maybeSingle\(\)/);
 assert.match(source,/updateError \|\| !saved \|\| saved.client_id !== profile.client_id/);
 assert.match(source,/stored\.client_id !== profile.client_id \|\| stored\.document_type !== type \|\| stored\.object_path !== path \|\| stored\.status !== "submitted"/);
 assert.match(source,/data\.client_id !== profile.client_id \|\| data\.status !== "submitted"/);
 assert.match(source,/upsert: false/);
});
