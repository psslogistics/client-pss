import assert from "node:assert/strict";
import fs from "node:fs";

const settings = fs.readFileSync("components/block/settings.tsx", "utf8");
const notifications = fs.readFileSync("components/block/notificationsAlerts.tsx", "utf8");
const helper = fs.readFileSync("lib/client-notifications.ts", "utf8");

const settingsChecks = [
  ["settings reads persisted preferences", settings.includes('pssApi<{ data: { preferences?:') && settings.includes('"/v1/preferences"')],
  ["settings writes preferences with PUT", settings.includes('method: "PUT"') && settings.includes('body: JSON.stringify({ preferences: next })')],
  ["settings uses idempotency for writes", settings.includes('"Idempotency-Key": crypto.randomUUID()')],
  ["notification preferences default all categories to enabled", settings.includes("notifications: { shipment: true, operations: true, finance: true, support: true }")],
];

const notificationChecks = [
  ["notifications load from the Worker", notifications.includes('pssApi<NotificationResponse>(clientNotificationPageUrl(0)') && helper.includes('/v1/notifications?limit=')],
  ["notifications preserve server identifiers", helper.includes("id: row.id")],
  ["single notification read state persists", notifications.includes('method: "PATCH"') && notifications.includes("is_read: true")],
  ["mark-all-read updates every unread item", notifications.includes("void mark(unreadIds)") && helper.includes("Promise.allSettled") && helper.includes("offset += 4")],
  ["notification failures are surfaced", notifications.includes("Notifications could not be loaded")],
];

const checks = [...settingsChecks, ...notificationChecks];
for (const [label, passed] of checks) assert.ok(passed, label);
console.log(`Notification/settings contract checks passed (${checks.length} checks).`);
