import test from "node:test";
import assert from "node:assert/strict";
import { exactSupportShipment, isClosedSupportTicket, mergeSupportMessagePage, mergeSupportPage, messagesForTicket, selectedVisibleTicket, SupportMutationKeys } from "../lib/support-ticket-workspace.ts";

const ticket = id => ({ id, title: id, description: "Description", status: "open", priority: "normal", created_at: "", updated_at: "" });
const message = (id, ticketId) => ({ id, ticket_id: ticketId, message: "Reply", created_at: "", author_user_id: "actor" });
const page = (data, offset, total) => ({ data, pagination: { offset, total, next_offset: offset + data.length, has_more: offset + data.length < total } });

test("selection is always a visible ticket and closed statuses are normalized", () => {
  assert.equal(selectedVisibleTicket([ticket("two")], "one").id, "two");
  assert.equal(selectedVisibleTicket([], "one"), null);
  assert.equal(isClosedSupportTicket(" Resolved "), true);
  assert.equal(isClosedSupportTicket("open"), false);
});
test("one partial match or duplicate exact match does not auto-link", () => {
  const one = { id: "one", reference: "LR123", consignee: "", exactReferences: ["LR123", "ORDER9"] };
  assert.equal(exactSupportShipment([one], "LR12"), null);
  assert.equal(exactSupportShipment([one], " order9 "), one);
  assert.equal(exactSupportShipment([one, { ...one, id: "two" }], "LR123"), null);
});
test("register pages preserve older tickets and reject drift, duplicates, invalid offsets", () => {
  const first = mergeSupportPage([], page([ticket("one"), ticket("two")], 0, 3), 0);
  assert.equal(first.hasMore, true);
  const second = mergeSupportPage(first.tickets, page([ticket("three")], 2, 3), 2);
  assert.deepEqual(second.tickets.map(x => x.id), ["one", "two", "three"]);
  assert.equal(second.hasMore, false);
  assert.throws(() => mergeSupportPage(first.tickets, page([ticket("two")], 2, 3), 2));
  assert.throws(() => mergeSupportPage(first.tickets, page([ticket("three")], 1, 3), 2));
  assert.throws(() => mergeSupportPage([], page([], 0, 3), 0));
  assert.throws(() => mergeSupportPage([], { data: [{ id: "ack-only" }], pagination: { offset: 0, total: 1, next_offset: 1, has_more: false } }, 0));
});
test("thread pages reject cross-ticket content, duplicate messages, and changed totals", () => {
  const first = mergeSupportMessagePage([], page([message("new", "a")], 0, 2), "a", 0);
  const second = mergeSupportMessagePage(first.messages, page([message("old", "a")], 1, 2), "a", 1, 2);
  assert.deepEqual(second.messages.map(x => x.id).reverse(), ["old", "new"]);
  assert.throws(() => mergeSupportMessagePage(first.messages, page([message("foreign", "b")], 1, 2), "a", 1, 2));
  assert.throws(() => mergeSupportMessagePage(first.messages, page([message("new", "a")], 1, 2), "a", 1, 2));
  assert.throws(() => mergeSupportMessagePage(first.messages, page([message("old", "a")], 1, 3), "a", 1, 2));
  assert.deepEqual(messagesForTicket([message("foreign", "b"), message("own", "a")], "a").map(row => row.id), ["own"]);
});
test("lost acknowledgements reuse exact actor, endpoint, payload; confirmed success releases key", () => {
  let sequence = 0, now = 0;
  const keys = new SupportMutationKeys(() => `key-${++sequence}`, () => now);
  const one = keys.key("actorA", "/tickets", "bodyA");
  assert.equal(keys.key("actorA", "/tickets", "bodyA"), one);
  assert.notEqual(keys.key("actorB", "/tickets", "bodyA"), one);
  assert.notEqual(keys.key("actorA", "/tickets", "bodyB"), one);
  assert.notEqual(keys.key("actorA", "/tickets/a/messages", "bodyA"), one);
  keys.complete("actorA", "/tickets", "bodyA", "wrong-key");
  assert.equal(keys.key("actorA", "/tickets", "bodyA"), one);
  keys.complete("actorA", "/tickets", "bodyA", one);
  assert.notEqual(keys.key("actorA", "/tickets", "bodyA"), one);
  now = 23 * 60 * 60 * 1000;
  assert.throws(() => keys.key("actorA", "/tickets", "bodyA"), /retry window expired/);
  assert.throws(() => keys.key("", "/tickets", "bodyA"), /Sign in/);
});
