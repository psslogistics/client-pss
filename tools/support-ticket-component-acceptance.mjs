// Isolated event-driven verification of the actual Client component. Run with
// React's matching test renderer installed in a disposable checkout:
// npm pack react-test-renderer@19.2.8 --pack-destination /tmp
// mkdir -p node_modules/react-test-renderer
// tar -xzf /tmp/react-test-renderer-19.2.8.tgz -C node_modules/react-test-renderer --strip-components=1
// node tools/support-ticket-component-acceptance.mjs
// No network, credentials, production account or fixture database.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import React from "react";
import Renderer, { act } from "react-test-renderer";
import ts from "typescript";
import * as helpers from "../lib/support-ticket-workspace.ts";
import * as references from "../lib/client-shipment-reference.ts";
const require = createRequire(import.meta.url);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.window = { setTimeout, clearTimeout };
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const deferred = () => { let resolve, reject; const promise = new Promise((r, j) => { resolve = r; reject = j; }); return { promise, resolve, reject }; };
let actor = "actorA", authChange, reference = "", requests, postHandler, getHandler;
const auth = { getSession: async () => ({ data: { session: { user: { id: actor } } } }), onAuthStateChange: callback => { authChange = callback; return { data: { subscription: { unsubscribe() {} } } }; } };
const api = { pssApi: async (url, options = {}) => { requests.push({ url, options }); return options.method === "POST" ? postHandler(url, options) : getHandler(url, options); }, getPssErrorDetails: error => ({ message: error.message }) };
const mockIcons = new Proxy({}, { get: (_target, key) => key === "__esModule" ? true : () => null });
const mocks = {
  "next/navigation": { useSearchParams: () => new URLSearchParams(reference ? { reference } : {}) },
  "lucide-react": mockIcons,
  "@/lib/pss-api": api,
  "@/lib/date-format": { formatDateTime: value => value },
  "@/lib/utils": { cn: (...values) => values.filter(Boolean).join(" ") },
  "@/lib/supabase/client": { createClient: () => ({ auth }) },
  "@/lib/client-shipment-reference": references,
  "@/lib/support-ticket-workspace": helpers,
  "@/components/ui/skeleton": { SkeletonButton: () => null, SkeletonHeading: () => null, SkeletonSplitPane: () => null, SkeletonText: () => null },
};
const source = readFileSync(new URL("../components/block/supportTicketCreation.tsx", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
const module = { exports: {} };
new Function("require", "module", "exports", js)(name => name in mocks ? mocks[name] : require(name), module, module.exports);
const Component = module.exports.default;
const ticket = (id, status = "open", title = `Ticket ${id}`) => ({ id, title, description: `Description ${id}`, status, priority: "normal", created_at: "2026-12-24", updated_at: "2026-12-24" });
const message = (id, ticketId, text = `Message ${id}`) => ({ id, ticket_id: ticketId, message: text, author_user_id: "actorA", created_at: "2026-12-24" });
const page = (records, offset = 0, total = records.length) => ({ data: records, pagination: { offset, total, next_offset: offset + records.length, has_more: offset + records.length < total } });
const flush = async (ms = 5) => { await act(async () => { await delay(ms); }); };
let view, status = "Open";
const render = () => React.createElement(Component, { statusFilter: status, onStatusChange: value => { status = value; view.update(render()); } });
const updateStatus = async value => { status = value; await act(async () => view.update(render())); await flush(); };
const jsonText = () => JSON.stringify(view.toJSON());
const has = string => jsonText().includes(string);
const text = node => Array.isArray(node) ? node.map(text).join(" ") : typeof node === "string" ? node : node?.children ? text(node.children) : "";
const button = label => {
  const found = view.root.findAllByType("button").find(node => text(node).includes(label));
  assert.ok(found, `Button not found: ${label}`);
  return found;
};
const input = (attribute, value) => {
  const node = view.root.findAll(node => (node.type === "textarea" || node.type === "input") && node.props[attribute] === value)[0];
  assert.ok(node, `Input not found: ${value}`);
  return node;
};
const click = async label => { await act(async () => button(label).props.onClick()); await flush(); };
const change = async (node, value) => { await act(async () => node.props.onChange({ target: { value } })); };
const mount = async (getter, poster) => {
  requests = []; getHandler = getter; postHandler = poster; status = "Open"; actor = "actorA"; reference = "";
  await act(async () => { view = Renderer.create(render()); });
  await flush();
};
const unmount = async () => { await act(async () => view.unmount()); };
const calls = () => requests.filter(x => x.options.method === "POST");
let passed = 0;
try {
  // A late GET and subsequent reply acknowledgement for A cannot render A in B.
  // A resolved/closed tab must select its own ticket instead of a stale open ticket.
  const oldConversation = deferred(), oldReply = deferred();
  let slowA = true;
  await mount(async url => {
    if (url.startsWith("/v1/tickets?")) return page([ticket("A"), ticket("B"), ticket("C", "closed")]);
    if (url.includes("/A/messages") && slowA) return oldConversation.promise;
    const id = url.match(/tickets\/([^/]+)/)[1];
    return page([message("m" + id, id, "Conversation " + id)]);
  }, async () => oldReply.promise);
  assert.ok(has("Loading conversation"));
  await click("Ticket B");
  assert.ok(has("Conversation B"));
  await act(async () => oldConversation.resolve(page([message("mA", "A", "SECRET A")])));
  await flush();
  assert.ok(!has("SECRET A"));
  await updateStatus("Closed");
  assert.ok(has("Ticket C") && has("can no longer receive replies") && !has("Write a reply"));
  await updateStatus("Open"); slowA = false; await click("Ticket A");
  await change(input("aria-label", "Write a reply"), "Reply A");
  await click("Send");
  await click("Ticket B");
  assert.ok(has("Conversation B") && !has("Reply A"));
  await act(async () => oldReply.resolve({ data: { id: "replyA", ticket_id: "A" } }));
  await flush();
  assert.ok(has("Conversation B") && !has("Conversation A") && has("Reply sent"));
  assert.equal(calls()[0].url, "/v1/tickets/A/messages");
  await unmount(); passed++;

  // Register pagination includes tickets beyond the first 100; message history
  // uses recent-first pages and displays their chronological order.
  await mount(async url => {
    if (url.startsWith("/v1/tickets?")) return url.includes("offset=100") ? page([ticket("old", "closed")], 100, 101) : page(Array.from({ length: 100 }, (_, i) => ticket("r" + i)), 0, 101);
    const id = url.match(/tickets\/([^/]+)/)[1];
    return url.includes("offset=100") ? page([message("older", id, "Oldest loaded text")], 100, 101) : page(Array.from({ length: 100 }, (_, i) => message("new" + i, id, "New text " + i)), 0, 101);
  }, async () => { throw Error("Unexpected POST"); });
  assert.ok(has("Showing ") && has("of "));
  await click("Load older messages");
  assert.ok(has("Oldest loaded text") && jsonText().indexOf("Oldest loaded text") < jsonText().indexOf("New text 99"));
  await updateStatus("Closed");
  assert.ok(has("No matching loaded tickets"));
  await click("Load more tickets");
  assert.ok(has("Ticket old") && has("can no longer receive replies"));
  await unmount(); passed++;

  // A single partial result must not attach itself. Actual POST ack only holds
  // the ID; a real readback replaces it. Lost responses replay the original key.
  let saved = false, first = true, storedKey;
  await mount(async url => {
    if (url.startsWith("/v1/tickets?")) return page(saved ? [ticket("N", "open", "Canonical server title")] : [ticket("A")]);
    if (url.startsWith("/v1/shipments")) return { data: [{ id: "ship123", lr_number: "LR12345", consignee_name: "Synthetic client" }] };
    return page([message("m", url.match(/tickets\/([^/]+)/)[1])]);
  }, async (url, options) => {
    assert.equal(url, "/v1/tickets");
    const payload = JSON.parse(options.body);
    assert.equal(payload.shipment_id, "ship123");
    if (first) { first = false; storedKey = options.headers["Idempotency-Key"]; saved = true; throw new Error("Lost response after commit"); }
    assert.equal(options.headers["Idempotency-Key"], storedKey);
    return { data: { id: "N", status: "open", priority: "normal" } };
  });
  await click("New ticket");
  await change(input("placeholder", "Search by LR, AWB, or PSS reference"), "LR123");
  await flush(300);
  const subject = view.root.findAllByType("input").find(node => node.props.maxLength === 240);
  const description = view.root.findByType("textarea");
  await change(subject, "Subject");
  await change(description, "Description");
  await click("Submit ticket");
  assert.equal(calls().length, 0);
  assert.ok(has("Select the shipment explicitly"));
  await click("LR12345");
  await click("Submit ticket");
  assert.ok(has("Ticket creation not confirmed") && calls().length === 1);
  await click("Submit ticket");
  assert.equal(calls().length, 2);
  assert.ok(has("Canonical server title") && has("Description N") && has("Ticket created"));
  await unmount(); passed++;

  // Once a reply is confirmed, its draft is cleared even if readback fails;
  // account switch resets local drafts and cannot reuse an old request key.
  let failRead = false, replyAttempts = 0, lostKey;
  await mount(async url => {
    if (url.startsWith("/v1/tickets?")) return page([ticket(actor === "actorA" ? "A" : "B")]);
    if (failRead) throw Error("Synthetic message read failed");
    const id = url.match(/tickets\/([^/]+)/)[1];
    return page([message("m" + id, id, "Conversation " + id)]);
  }, async (url, options) => {
    replyAttempts++;
    if (replyAttempts === 1) { lostKey = options.headers["Idempotency-Key"]; throw Error("Lost response"); }
    if (replyAttempts === 2) assert.equal(options.headers["Idempotency-Key"], lostKey);
    if (replyAttempts === 3) assert.notEqual(options.headers["Idempotency-Key"], lostKey);
    failRead = true; return { data: { id: `reply${replyAttempts}`, ticket_id: url.match(/tickets\/([^/]+)/)[1] } };
  });
  await change(input("aria-label", "Write a reply"), "Identical reply");
  await click("Send"); assert.ok(has("Reply not confirmed"));
  await click("Send"); assert.ok(has("Reply sent") && has("could not load this conversation"));
  assert.equal(input("aria-label", "Write a reply").props.value, "");
  failRead = false; actor = "actorB";
  await act(async () => authChange("SIGNED_IN", { user: { id: actor } }));
  await flush(); assert.ok(has("Conversation B") && !has("Conversation A"));
  await change(input("aria-label", "Write a reply"), "Identical reply");
  await click("Send"); assert.equal(replyAttempts, 3);
  await unmount(); passed++;
  // A second deep-link navigation remounts the support form with its own
  // shipment reference and never carries the earlier linked shipment forward.
  await mount(async url => {
    if (url.startsWith("/v1/tickets?")) return page([ticket("A")]);
    if (url.startsWith("/v1/shipments")) {
      const ref = new URL(url, "https://fixture.invalid").searchParams.get("search");
      return { data: [{ id: "synthetic-" + ref, lr_number: ref, consignee_name: "Fixture" }] };
    }
    return page([message("m", "A")]);
  }, async () => { throw Error("Unexpected POST"); });
  reference = "  LR1  "; await act(async () => view.update(render())); await flush(300);
  assert.ok(has("Linked:") && has("LR1"));
  assert.ok(requests.some(({ url }) => url.startsWith("/v1/shipments") && new URL(url, "https://fixture.invalid").searchParams.get("search") === "LR1"), "Deep-link whitespace must not alter the shipment lookup");
  reference = "LR2"; await act(async () => view.update(render())); await flush(300);
  assert.ok(has("Linked:") && has("LR2") && !has("LR1"));
  await unmount(); passed++;
  console.log(`Actual SupportTicketCreation component scenarios passed: ${passed}/5.`);
} catch (error) {
  console.error(error);
  if (view) await unmount().catch(() => undefined);
  process.exitCode = 1;
}
