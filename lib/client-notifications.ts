import type { NotificationItem, NotificationCategory, NotificationTone } from "@/components/block/notifications-data";

export const CLIENT_NOTIFICATION_PAGE = 50;
export type NotificationResponse = { data: Record<string, unknown>[]; pagination?: { limit?: number; offset?: number; next_offset?: number; total?: number; has_more?: boolean } };
export const clientNotificationPageUrl = (offset: number) => "/v1/notifications?limit=" + CLIENT_NOTIFICATION_PAGE + "&offset=" + offset;
export const safeNotificationHref = (value: unknown): string => {
  if (typeof value !== "string" || !/^\/dashboard(?:\/|\?|$)/.test(value) || value.includes("\\") || [...value].some(character => character.charCodeAt(0) <= 32)) return "/dashboard";
  try {
    const parsed = new URL(value, "https://local.invalid");
    if (parsed.origin !== "https://local.invalid" || !/^\/dashboard(?:\/|$)/.test(parsed.pathname) || /%2f|%5c/i.test(parsed.pathname)) return "/dashboard";
  } catch { return "/dashboard"; }
  return value;
};
export function parseClientNotificationPage(response: NotificationResponse, offset: number, formatDate: (value: unknown) => string) {
  const page = response.pagination;
  if (!Array.isArray(response.data) || !page || page.limit !== CLIENT_NOTIFICATION_PAGE || page.offset !== offset ||
      !Number.isSafeInteger(page.total) || Number(page.total) < 0 || response.data.length > CLIENT_NOTIFICATION_PAGE ||
      page.next_offset !== offset + response.data.length || typeof page.has_more !== "boolean" ||
      (page.has_more && (response.data.length !== CLIENT_NOTIFICATION_PAGE || page.next_offset >= Number(page.total))) ||
      (!page.has_more && offset + response.data.length < Number(page.total))) throw new Error("The notification list changed or was incomplete. Refresh before continuing.");
  const seen = new Set<string>();
  const items: NotificationItem[] = response.data.map(row => {
    if (!row || typeof row.id !== "string" || !row.id || seen.has(row.id)) throw new Error("The notification list contained invalid or duplicate records.");
    seen.add(row.id);
    return {
      id: row.id, category: (String(row.category ?? "System").replace(/^\w/, (value) => value.toUpperCase()) as NotificationCategory),
      tone: (["warning", "critical", "success"].includes(String(row.type)) ? row.type : "info") as NotificationTone,
      title: String(row.title ?? "Notification"), message: String(row.message ?? ""),
      time: row.created_at ? formatDate(row.created_at) : "", unread: !(row.is_read === true || row.is_read === 1),
      actionLabel: "Open", actionHref: safeNotificationHref(row.action_href),
    };
  });
  return { items, nextOffset: page.next_offset as number, total: Number(page.total), hasMore: page.has_more };
}

export async function markClientNotificationsRead(ids: string[], write: (id: string) => Promise<{ data?: { id?: string; is_read?: boolean } }>, shouldContinue: () => boolean = () => true) {
  const pending = [...new Set(ids)];
  const confirmed: string[] = [], failed: string[] = [];
  // Mark read status has no financial effect. Bounded groups protect the
  // API and confirm individual results; failures are retryable independently.
  for (let offset = 0; offset < pending.length; offset += 4) {
    if (!shouldContinue()) break;
    const chunk = pending.slice(offset, offset + 4);
    const results = await Promise.allSettled(chunk.map(id => Promise.resolve().then(() => write(id))));
    results.forEach((result, index) => {
      const id = chunk[index];
      if (result.status === "fulfilled" && result.value.data?.id === id && result.value.data?.is_read === true) confirmed.push(id);
      else failed.push(id);
    });
  }
  return { confirmed, failed };
}
