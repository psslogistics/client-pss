import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { clientShipmentRegisterUrl, clientShipmentDisplayReference, normalizeShipmentSearch } from "../lib/client-shipment-register.ts";

test("all pages retain one encoded filter and express the real PSS/order identity", async () => {
  const term="  Invoice%_&#/'  ";
  const first = new URL(clientShipmentRegisterUrl(term,"In Transit",0),"https://fixture.test");
  const next = new URL(clientShipmentRegisterUrl(term,"In Transit",50),"https://fixture.test");
  assert.equal(first.searchParams.get("search"),term.trim());
  assert.equal(first.searchParams.get("status"),"in_transit");
  assert.equal(first.searchParams.get("view"),"client_register");
  first.searchParams.set("offset","50");
  assert.equal(first.href,next.href);
  assert.equal(normalizeShipmentSearch("  "+"x".repeat(200)).length,120);
  assert.equal(clientShipmentDisplayReference("PSS-123","ORDER-1","db-id"),"PSS-123");
  assert.equal(clientShipmentDisplayReference("","ORDER-1","db-id"),"ORDER-1");
  assert.equal(clientShipmentDisplayReference("","","db-id"),"db-id");
  const component=await readFile(new URL("../components/block/allShipments.tsx",import.meta.url),"utf8");
  assert.match(component,/pssApi<Page>\(pageUrl\(0\)\)/);
  assert.match(component,/pssApi<Page>\(pageUrl\(offset\)\)/);
  assert.match(component,/pssApi<Page>\(pageUrl\(pageOffset\)\)/);
  assert.match(component,/setSelectedIds\(new Set\(\)\); setOpenMenu\(null\)/);
  assert.match(component,/\(ready \? \[\.\.\.rows\] : \[\]\)/);
  assert.equal((component.match(/generation\.current !== current/g)??[]).length >= 7,true);
  assert.doesNotMatch(component,/searchable\(row\)|matchesCurrentFilter/);
});
