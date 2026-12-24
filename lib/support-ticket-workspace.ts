type TicketIdentity = { id: string };
export type SupportTicket = TicketIdentity & { title: string; description: string; status: string; priority: string; created_at: string; updated_at: string };
export type SupportMessage = TicketIdentity & { ticket_id: string; author_user_id: string; message: string; created_at: string };

export function isClosedSupportTicket(status: string | null | undefined) {
  return ["resolved", "closed"].includes(String(status ?? "").trim().toLowerCase());
}

/** Never select a ticket outside the currently visible list. */
export function selectedVisibleTicket<T extends TicketIdentity>(tickets: T[], preferredId: string): T | null {
  return tickets.find(ticket => ticket.id === preferredId) ?? tickets[0] ?? null;
}

/** A delayed conversation response is displayable only in its originating conversation. */
export function messagesForTicket(messages: SupportMessage[], ticketId: string) {
  return messages.filter(message => message.ticket_id === ticketId);
}

export type SupportShipmentChoice = { id: string; reference: string; consignee: string; exactReferences: string[] };

/** An arbitrary singleton search result is not an explicit shipment selection. */
export function exactSupportShipment(choices: SupportShipmentChoice[], reference: string) {
  const needle = reference.trim().toLowerCase();
  if (!needle) return null;
  const matches = choices.filter(choice => choice.exactReferences.some(value => value.trim().toLowerCase() === needle));
  return matches.length === 1 ? matches[0] : null;
}

type SupportPagination = { offset: number; next_offset: number; total: number; has_more: boolean };
export type SupportPage = { data: SupportTicket[]; pagination: SupportPagination };
export type SupportMessagePage = { data: SupportMessage[]; pagination: SupportPagination };
export function mergeSupportMessagePage(previous: SupportMessage[], page: SupportMessagePage, ticketId: string, offset: number, expectedTotal?: number) {
  const data = page?.data, pagination = page?.pagination;
  if (!Array.isArray(data) || !pagination || pagination.offset !== offset || !Number.isSafeInteger(pagination.total) || pagination.total < 0 ||
      pagination.next_offset !== offset + data.length || typeof pagination.has_more !== "boolean" ||
      pagination.has_more !== (pagination.next_offset < pagination.total) || (pagination.has_more && data.length === 0) ||
      pagination.total < offset + data.length || (expectedTotal !== undefined && pagination.total !== expectedTotal)) {
    throw new Error("Conversation changed while loading. Refresh messages before continuing.");
  }
  const seen = new Set(previous.map(message => message.id));
  for (const message of data) {
    if (!message?.id || message.ticket_id !== ticketId || typeof message.message !== "string" || seen.has(message.id)) {
      throw new Error("Conversation changed or contains a mismatched ticket. Refresh messages before continuing.");
    }
    seen.add(message.id);
  }
  return { messages: [...previous, ...data], nextOffset: pagination.next_offset, total: pagination.total, hasMore: pagination.has_more };
}
/** Validate offsets and duplicates; a changing page must never silently claim complete coverage. */
export function mergeSupportPage(previous: SupportTicket[], page: SupportPage, offset: number) {
  const data = page?.data;
  const pagination = page?.pagination;
  if (!Array.isArray(data) || !pagination || pagination.offset !== offset || !Number.isSafeInteger(pagination.total) || pagination.total < 0 ||
      pagination.next_offset !== offset + data.length || typeof pagination.has_more !== "boolean" ||
      (pagination.has_more && data.length === 0) || pagination.has_more !== (pagination.next_offset < pagination.total) || pagination.total < offset + data.length) {
    throw new Error("Ticket pagination response is incomplete. Refresh before continuing.");
  }
  const seen = new Set(previous.map(ticket => ticket.id));
  for (const ticket of data) {
    if (!ticket?.id || typeof ticket.title !== "string" || typeof ticket.description !== "string" || typeof ticket.status !== "string" || seen.has(ticket.id)) {
      throw new Error("The ticket register changed while loading. Refresh before continuing.");
    }
    seen.add(ticket.id);
  }
  return { tickets: [...previous, ...data], nextOffset: pagination.next_offset, hasMore: pagination.has_more, total: pagination.total };
}

/** Worker idempotency is scoped to client + endpoint and lasts 24h.
 * Keep uncertain keys in the authenticated component's memory only. An identical
 * retry within the window receives the original result; a confirmed success
 * releases the key so a later deliberate identical message remains possible.
 * Don't create a new key automatically after a potentially committed key expires. */
export class SupportMutationKeys {
  private pending = new Map<string, { key: string; startedAt: number }>();
  private readonly createKey: () => string;
  private readonly now: () => number;
  constructor(createKey: () => string, now: () => number = Date.now) {
    this.createKey = createKey;
    this.now = now;
  }
  private signature(actor: string, endpoint: string, body: string) {
    return JSON.stringify([actor, endpoint, body]);
  }
  key(actor: string, endpoint: string, body: string) {
    if (!actor) throw new Error("Sign in again before submitting a ticket.");
    const signature = this.signature(actor, endpoint, body);
    const old = this.pending.get(signature);
    if (old) {
      // Margin for clock/network differences from the Worker's 24-hour cache.
      if (this.now() - old.startedAt >= 23 * 60 * 60 * 1000) throw new Error("The retry window expired. Refresh and check whether this request was already saved before starting a new one.");
      return old.key;
    }
    if (this.pending.size >= 100) throw new Error("Too many unconfirmed requests. Refresh and check the ticket register before continuing.");
    const key = this.createKey();
    this.pending.set(signature, { key, startedAt: this.now() });
    return key;
  }
  complete(actor: string, endpoint: string, body: string, key: string) {
    const signature = this.signature(actor, endpoint, body);
    if (this.pending.get(signature)?.key === key) this.pending.delete(signature);
  }
}
