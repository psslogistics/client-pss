import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

const source = readFileSync(new URL("../components/block/allShipments.tsx", import.meta.url), "utf8");
const tree = ts.createSourceFile("allShipments.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const vars = new Map();
function walk(node) {
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) vars.set(node.name.text, node.getText(tree));
  ts.forEachChild(node, walk);
}
walk(tree);
const names = ["textValue", "dimensionsForExport", "csvCell", "downloadShipmentData"];
for (const name of names) assert.ok(vars.has(name), "Missing declaration: " + name);
const js = ts.transpileModule(names.map((name) => "const " + vars.get(name) + ";").join("\n") + "\nreturn downloadShipmentData;", { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const fixture = [
  { pssTracking: "MOCK-1", storedPssReference: "MOCK-1", id:"local-1", consignor: 'Delhi, "North"', consignee: "  =TEST()", pieces: 3, weight: "36 kg", dimensionsJson: JSON.stringify([{ quantity: 2, length: 50, width: 40, height: 30 }, { quantity: 1, length: 30, width: 20, height: 10 }]), boxAwbs: ["BOX-1"], status: "Booked" },
  { pssTracking: "ORDER-2", orderId:"ORDER-2", id:"local-2", consignor: "Delhi", consignee: "Noida", pieces: 1, weight: "20 kg", boxAwbs: [], status: "Delivered" },
];
let blob, clicked = 0, filename, notice;
const build = new Function("selectedRows", "setNotice", "URL", "document", "window", js);
const fakeUrl = { createObjectURL: (value) => { blob = value; return "blob:fixture"; }, revokeObjectURL: () => {} };
const fakeDoc = { createElement: () => ({ click() { clicked++; filename = this.download; } }) };
const fakeWindow = { setTimeout: (fn) => fn() };
build([], () => {}, fakeUrl, fakeDoc, fakeWindow)();
assert.equal(clicked, 0);
build(fixture, (value) => { notice = value; }, fakeUrl, fakeDoc, fakeWindow)();
assert.equal(clicked, 1);
assert.equal(filename, "pss-shipments.csv");
assert.equal(notice, "2 shipments exported.");
assert.deepEqual(Array.from(new Uint8Array(await blob.arrayBuffer()).slice(0, 3)), [239, 187, 191]);
const [, mixed, legacy] = (await blob.text()).split("\n");
assert.ok(mixed.includes('2 × 50 × 40 × 30 cm; 1 × 30 × 20 × 10 cm'));
assert.ok(mixed.includes('"Delhi, ""North"""'));
assert.ok(mixed.includes("\"'  =TEST()\""));
assert.ok(legacy.includes('"1","20","","","Delivered"'));
assert.ok(legacy.startsWith('"","Delhi"'));
assert.ok(legacy.endsWith('"ORDER-2","","local-2"'));
console.log("Shipment CSV selection, grouped dimensions, legacy blanks and Excel-safe text passed.");
