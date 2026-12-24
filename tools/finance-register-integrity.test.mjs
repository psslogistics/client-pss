import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";

const source = readFileSync(new URL("../lib/finance-contract.ts", import.meta.url), "utf8");
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const module = { exports: {} };
new Function("require", "module", "exports", code)(() => { throw Error("Unexpected dependency"); }, module, module.exports);
const read = (value, kind = "billing") => module.exports.readFinanceRegister(value, kind);
const row = { id: "A", amount: 100, status: "paid", client_id: "fixture" };
test("finance registers cannot present missing/malformed rows as zero balances or empty history", () => {
  for (const invalid of [null, {}, { data: null }, { data: {} }, { data: [{...row, amount: ""}] }, { data: [{...row, amount: "NaN"}] }, { data: [{ ...row, amount: null }] }, { data: [{...row, status:null}] }, { data: [{...row,id:""}] }]) assert.throws(() => read(invalid), /invalid|incomplete/i);
  assert.deepEqual(read({data:[]}), []);
  assert.deepEqual(read({data:[row]}), [row]);
});
test("duplicate/mixed-tenant finance rows fail closed; valid numeric strings stay exact", () => {
  assert.throws(() => read({data:[row,{...row, amount:900}]}), /duplicate/i);
  assert.throws(() => read({data:[row,{...row,id:"B",client_id:"other"}]}), /account/i);
  assert.throws(() => read({data:[row]}, "wallet"), /invalid|incomplete/i);
  assert.deepEqual(read({data:[{...row,type:"debit",amount:"100.25"}]}, "wallet")[0].amount, 100.25);
});