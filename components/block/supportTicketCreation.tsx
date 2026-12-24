"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { LifeBuoy, MessageSquare, RefreshCw, Search, Send, ShieldCheck } from "lucide-react";
import { getPssErrorDetails, pssApi } from "@/lib/pss-api";
import { formatDateTime } from "@/lib/date-format";
import { cn } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { clientShipmentReference } from "@/lib/client-shipment-reference";
import { exactSupportShipment, isClosedSupportTicket, mergeSupportPage, mergeSupportMessagePage, messagesForTicket, selectedVisibleTicket, SupportMutationKeys, type SupportMessage, type SupportMessagePage, type SupportPage, type SupportShipmentChoice, type SupportTicket } from "@/lib/support-ticket-workspace";
import { SkeletonButton, SkeletonHeading, SkeletonSplitPane, SkeletonText } from "@/components/ui/skeleton";

const button = "inline-flex items-center justify-center gap-2 rounded-lg border border-input px-3 py-2 text-xs font-semibold transition hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50";
const primary = "inline-flex items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50";

export default function SupportTicketCreation(props: { statusFilter?: string; onStatusChange?: (status: string) => void }) {
  const reference = useSearchParams().get("reference")?.trim() || "";
  const [actor, setActor] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let current = true;
    let eventSeen = false;
    const auth = createClient().auth;
    const { data: subscription } = auth.onAuthStateChange((_event, session) => {
      eventSeen = true;
      if (current) setActor(session?.user.id ?? null);
    });
    void auth.getSession().then(({ data }) => {
      if (current && !eventSeen) setActor(data.session?.user.id ?? null);
    }).catch(() => { if (current && !eventSeen) setActor(null); });
    return () => { current = false; subscription.subscription.unsubscribe(); };
  }, []);
  if (actor === undefined) return <SupportLoading />;
  if (!actor) return <p role="alert" className="p-4 text-sm text-destructive">Sign in again to view support tickets.</p>;
  // The keyed child discards all conversations, pending keys and drafts on
  // authenticated account change. They are never stored in browser storage.
  return <SupportWorkspace key={JSON.stringify([actor, reference])} actor={actor} reference={reference} {...props} />;
}

function SupportLoading() {
  return <div className="w-full space-y-3" role="status" aria-label="Loading support tickets" aria-busy="true"><div className="flex items-center justify-between rounded-xl border border-border bg-card p-4"><div><SkeletonHeading className="w-40" /><SkeletonText className="mt-2 w-64" /></div><SkeletonButton className="w-28" /></div><SkeletonSplitPane /></div>;
}

type Conversation = { ticketId: string; messages: SupportMessage[]; error: string; loading: boolean; loadingOlder: boolean; nextOffset: number; total: number; hasMore: boolean };
const emptyConversation = (ticketId: string): Conversation => ({ ticketId, messages: [], error: "", loading: true, loadingOlder: false, nextOffset: 0, total: 0, hasMore: false });

function SupportWorkspace({ actor, reference, statusFilter = "Open", onStatusChange }: { actor: string; reference: string; statusFilter?: string; onStatusChange?: (status: string) => void }) {
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [nextOffset, setNextOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [pageError, setPageError] = useState("");
  const [selection, setSelectedId] = useState("");
  const [conversation, setConversation] = useState<Conversation>({ ...emptyConversation(""), loading: false });
  const conversationVersion = useRef(0);
  const [messagesReloadKey, setMessagesReloadKey] = useState(0);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<"tickets" | "new">("tickets");
  const [subject, setSubject] = useState<string | null>(null);
  const [description, setDescription] = useState<string | null>(null);
  const [dismissedReference, setDismissedReference] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const mutationBusy = useRef(false);
  const requests = useRef(new SupportMutationKeys(() => crypto.randomUUID()));
  const listVersion = useRef(0);
  const [shipmentQuery, setShipmentQuery] = useState(reference);
  const [shipmentResults, setShipmentResults] = useState<{ query: string; choices: SupportShipmentChoice[]; error: string; loading: boolean }>({ query: "", choices: [], error: "", loading: true });
  const [linkedShipment, setLinkedShipment] = useState<SupportShipmentChoice | null>(null);
  const userEditedShipment = useRef(false);
  const activeTab = reference && dismissedReference !== reference ? "new" : tab;
  const ticketSubject = subject ?? (reference && dismissedReference !== reference ? `Shipment support request — ${reference}` : "");
  const ticketDescription = description ?? (reference && dismissedReference !== reference ? `Please review shipment ${reference}.` : "");
  const load = useCallback(async () => {
    const version = ++listVersion.current;
    setLoading(true); setLoadingMore(false); setLoadError(""); setPageError("");
    try {
      const page = await pssApi<SupportPage>("/v1/tickets?limit=100&offset=0", { cache: "no-store", expectedUserId: actor });
      if (version !== listVersion.current) return false;
      const merged = mergeSupportPage([], page, 0);
      setTickets(merged.tickets); setNextOffset(merged.nextOffset); setHasMore(merged.hasMore); setTotal(merged.total);
      setMessagesReloadKey(value => value + 1);
      return true;
    } catch (error) {
      if (version !== listVersion.current) return false;
      const details = getPssErrorDetails(error, "Support tickets are temporarily unavailable.");
      setLoadError(details.message); return false;
    } finally { if (version === listVersion.current) setLoading(false); }
  }, [actor]);
  async function loadMore() {
    if (loading || loadingMore || !hasMore || loadError || pageError) return;
    const version = ++listVersion.current;
    setLoadingMore(true);
    try {
      const page = await pssApi<SupportPage>(`/v1/tickets?limit=100&offset=${nextOffset}`, { cache: "no-store", expectedUserId: actor });
      if (version !== listVersion.current) return;
      const merged = mergeSupportPage(tickets, page, nextOffset);
      if (merged.total !== total) throw new Error("The ticket register changed while loading. Refresh before continuing.");
      setTickets(merged.tickets); setNextOffset(merged.nextOffset); setHasMore(merged.hasMore);
    } catch (error) {
      if (version === listVersion.current) setPageError(getPssErrorDetails(error, "More tickets could not be loaded. Refresh and try again.").message);
    } finally {
      if (version === listVersion.current) setLoadingMore(false);
    }
  }
  const invalidateList = useCallback(() => { ++listVersion.current; }, []);
  useEffect(() => { void load(); return invalidateList; }, [load, invalidateList]);

  useEffect(() => {
    if (activeTab !== "new" || linkedShipment) return;
    let cancelled = false;
    const search = shipmentQuery.trim();
    const timer = window.setTimeout(() => {
      setShipmentResults({ query: search, choices: [], error: "", loading: true });
      void pssApi<{ data?: Array<Record<string, unknown>> }>(`/v1/shipments?limit=20&offset=0${search ? `&search=${encodeURIComponent(search)}` : ""}`, { cache: "no-store", expectedUserId: actor })
        .then((result) => {
          if (cancelled) return;
          const choices = (result.data ?? []).map((row) => {
            const id = String(row.id ?? "");
            const consignee = typeof row.consignee === "string" ? row.consignee : row.consignee && typeof row.consignee === "object"
              ? (row.consignee as Record<string, unknown>).name : row.consignee_name ?? (row.destination_address && typeof row.destination_address === "object" ? (row.destination_address as Record<string, unknown>).name : undefined);
            const exactReferences = [row.lr_number, row.master_awb, row.awb, row.tracking_number, row.provider_reference, row.order_id, row.client_order_id, row.pss_reference].filter((value): value is string => typeof value === "string" && Boolean(value.trim()));
            return { id, reference: clientShipmentReference(row), consignee: String(consignee ?? "Consignee unavailable"), exactReferences };
          }).filter(row => row.id);
          setShipmentResults({ query: search, choices, error: "", loading: false });
          // A deep link is explicit intent only when its reference matches one
          // exact shipment; typed or partial results always require selection.
          if (!userEditedShipment.current && search === reference) {
            const match = exactSupportShipment(choices, reference);
            if (match) setLinkedShipment(match);
          }
        })
        .catch(error => { if (!cancelled) setShipmentResults({ query: search, choices: [], loading: false, error: getPssErrorDetails(error, "Shipment search is temporarily unavailable.").message }); });
    }, 250);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [activeTab, shipmentQuery, linkedShipment, reference, actor]);

  const shipmentLoading = shipmentResults.query !== shipmentQuery.trim() || shipmentResults.loading;
  const shipmentChoices = shipmentLoading ? [] : shipmentResults.choices;
  const shipmentError = shipmentLoading ? "" : shipmentResults.error;
  const filtered = useMemo(() => tickets.filter((ticket) => {
    const status = String(ticket.status ?? "").trim().toLowerCase();
    const selectedStatus = statusFilter.toLowerCase();
    const statusMatches = selectedStatus === "open" ? !isClosedSupportTicket(status) : status === selectedStatus;
    return statusMatches && `${ticket.title} ${ticket.description} ${ticket.status}`.toLowerCase().includes(query.toLowerCase().trim());
  }), [tickets, query, statusFilter]);
  const selected = loadError ? null : selectedVisibleTicket(filtered, selection);
  const selectedId = selected?.id ?? "";
  const selectedIsClosed = Boolean(selected && isClosedSupportTicket(selected.status));
  const draft = drafts[selectedId] ?? "";
  const messages = conversation.ticketId === selectedId ? messagesForTicket(conversation.messages, selectedId).reverse() : [];
  const canLoadOlder = conversation.ticketId === selectedId && conversation.hasMore && conversation.nextOffset < 2000;
  const conversationCoverage = conversation.ticketId === selectedId ? `Latest ${conversation.messages.length} of ${conversation.total} messages${conversation.hasMore && conversation.nextOffset >= 2000 ? " · Display limit reached (2,000)" : ""}` : "";
  const messagesError = conversation.ticketId === selectedId ? conversation.error : "";
  const messagesLoading = Boolean(selectedId && (conversation.ticketId !== selectedId || conversation.loading));
  const invalidateConversation = useCallback(() => { ++conversationVersion.current; }, []);
  useEffect(() => {
    const version = ++conversationVersion.current;
    if (!selectedId) return;
    setConversation(emptyConversation(selectedId));
    void pssApi<SupportMessagePage>(`/v1/tickets/${encodeURIComponent(selectedId)}/messages?limit=100&offset=0`, { cache: "no-store", expectedUserId: actor }).then(result => {
      if (version !== conversationVersion.current) return;
      const merged = mergeSupportMessagePage([], result, selectedId, 0);
      setConversation({ ...merged, ticketId: selectedId, error: "", loading: false, loadingOlder: false });
    }).catch(error => {
      if (version === conversationVersion.current) setConversation({ ...emptyConversation(selectedId), error: getPssErrorDetails(error, "Ticket messages are temporarily unavailable.").message, loading: false });
    });
    return invalidateConversation;
  }, [selectedId, messagesReloadKey, actor, invalidateConversation]);
  async function loadOlderMessages() {
    if (!canLoadOlder || messagesLoading || conversation.loadingOlder || messagesError) return;
    const version = ++conversationVersion.current;
    setConversation(current => ({ ...current, loadingOlder: true }));
    try {
      const result = await pssApi<SupportMessagePage>(`/v1/tickets/${encodeURIComponent(selectedId)}/messages?limit=100&offset=${conversation.nextOffset}`, { cache: "no-store", expectedUserId: actor });
      if (version !== conversationVersion.current) return;
      const merged = mergeSupportMessagePage(conversation.messages, result, selectedId, conversation.nextOffset, conversation.total);
      setConversation({ ...merged, ticketId: selectedId, error: "", loading: false, loadingOlder: false });
    } catch (error) {
      if (version === conversationVersion.current) setConversation(current => ({ ...current, error: getPssErrorDetails(error, "Older messages could not be loaded. Refresh messages and try again.").message, loadingOlder: false }));
    }
  }

  const verifiedActor = async () => {
    const { data } = await createClient().auth.getSession();
    if (data.session?.user.id !== actor) throw new Error("Your account changed. Open support again before submitting.");
  };
  const createTicket = async () => {
    if (mutationBusy.current) return;
    const title = ticketSubject.trim(), initialMessage = ticketDescription.trim();
    if (!title || !initialMessage) { setNotice("Subject and description are required."); return; }
    if (title.length > 240 || initialMessage.length > 10000) { setNotice("Subject must be 240 characters or fewer and description 10,000 or fewer."); return; }
    if (shipmentQuery.trim() && !linkedShipment) { setNotice("Select the shipment explicitly, or clear the shipment search to create a general ticket."); return; }
    mutationBusy.current = true; setBusy(true); setNotice("");
    const endpoint = "/v1/tickets";
    const body = JSON.stringify({ title, description: initialMessage, priority: "normal", ...(linkedShipment ? { shipment_id: linkedShipment.id } : {}) });
    try {
      await verifiedActor();
      const key = requests.current.key(actor, endpoint, body);
      const result = await pssApi<{ data: { id: string } }>(endpoint, { method: "POST", expectedUserId: actor, headers: { "Idempotency-Key": key }, body });
      if (typeof result.data?.id !== "string" || !result.data.id) throw new Error("Ticket submission response was incomplete. Retry the same request.");
      requests.current.complete(actor, endpoint, body, key);
      setSelectedId(result.data.id); setSubject(null); setDescription(null); setDismissedReference(reference); setTab("tickets");
      setLinkedShipment(null); setShipmentQuery(""); userEditedShipment.current = true;
      setQuery(""); onStatusChange?.("Open");
      setNotice("Ticket created. Refreshing the ticket register…");
      // POST returns the ID and acknowledgement, not the complete ticket.
      const refreshed = await load();
      setNotice(refreshed ? "Ticket created. Select it in Open tickets to follow up." : "Ticket created, but the register could not be refreshed. Refresh tickets; do not submit it again.");
    } catch (error) { setNotice(`Ticket creation not confirmed: ${getPssErrorDetails(error, "The support ticket could not be confirmed.").message} Retry only with the same details if uncertain.`); }
    finally { mutationBusy.current = false; setBusy(false); }
  };
  const sendMessage = async () => {
    if (mutationBusy.current || !selected || selectedIsClosed || !draft.trim()) return;
    mutationBusy.current = true; setBusy(true); setNotice("");
    const ticketId = selected.id, submitted = draft;
    const endpoint = `/v1/tickets/${encodeURIComponent(ticketId)}/messages`;
    const body = JSON.stringify({ message: submitted.trim() });
    try {
      await verifiedActor();
      const key = requests.current.key(actor, endpoint, body);
      const result = await pssApi<{ data: { id: string; ticket_id: string } }>(endpoint, { method: "POST", expectedUserId: actor, headers: { "Idempotency-Key": key }, body });
      if (typeof result.data?.id !== "string" || !result.data.id || result.data.ticket_id !== ticketId) throw new Error("Reply submission response was incomplete. Retry the same reply.");
      requests.current.complete(actor, endpoint, body, key);
      setDrafts(current => current[ticketId] === submitted ? { ...current, [ticketId]: "" } : current);
      setMessagesReloadKey(value => value + 1);
      setNotice("Reply sent. Conversation is refreshing.");
    } catch (error) { setNotice(`Reply not confirmed: ${getPssErrorDetails(error, "The support message could not be confirmed.").message} Retry the same reply if uncertain.`); }
    finally { mutationBusy.current = false; setBusy(false); }
  };
  if (activeTab === "new") return <div className="mx-auto w-full max-w-3xl space-y-5 rounded-xl border border-border bg-card p-5"><div className="flex items-center gap-2"><LifeBuoy className="size-5 text-primary" /><div><h1 className="text-base font-semibold">Create a support ticket</h1><p className="text-xs text-muted-foreground">Your request will be saved securely.</p></div></div><label className="grid gap-1.5 text-xs font-semibold">Link a shipment (optional)<input value={shipmentQuery} onChange={(event) => { userEditedShipment.current = true; setLinkedShipment(null); setShipmentQuery(event.target.value); }} disabled={busy} placeholder="Search by LR, AWB, or PSS reference" className="h-10 rounded-lg border border-input bg-background px-3 text-sm" /></label>{linkedShipment ? <div role="status" className="flex items-center justify-between gap-3 rounded-lg border border-primary/40 bg-primary/5 p-3 text-xs"><span>Linked: <strong>{linkedShipment.reference}</strong> · {linkedShipment.consignee}</span><button type="button" className={button} disabled={busy} onClick={() => { userEditedShipment.current = true; setLinkedShipment(null); setShipmentQuery(""); }}>Clear shipment</button></div> : shipmentError ? <p role="alert" className="text-xs text-destructive">{shipmentError}</p> : <div className="max-h-36 overflow-y-auto rounded-lg border border-border">{shipmentLoading ? <p className="p-3 text-xs text-muted-foreground">Searching shipments…</p> : shipmentChoices.length ? shipmentChoices.map((shipment) => <button key={shipment.id} type="button" disabled={busy} onClick={() => { userEditedShipment.current = true; setLinkedShipment(shipment); }} className="flex w-full items-center justify-between gap-3 border-b border-border px-3 py-2 text-left text-xs last:border-0 hover:bg-accent"><span className="font-semibold">{shipment.reference}</span><span className="truncate text-muted-foreground">{shipment.consignee}</span></button>) : <p className="p-3 text-xs text-muted-foreground">No matching shipments. You can still create a general support ticket.</p>}</div>}<label className="grid gap-1.5 text-xs font-semibold">Subject<input value={ticketSubject} maxLength={240} disabled={busy} onChange={(event) => setSubject(event.target.value)} className="h-10 rounded-lg border border-input bg-background px-3 text-sm" /></label><label className="grid gap-1.5 text-xs font-semibold">Description<textarea value={ticketDescription} maxLength={10000} disabled={busy} onChange={(event) => setDescription(event.target.value)} rows={7} className="rounded-lg border border-input bg-background px-3 py-2 text-sm" /></label><div className="flex gap-2"><button className={button} disabled={busy} onClick={() => { setDismissedReference(reference); setTab("tickets"); }}>Cancel</button><button className={primary} disabled={busy} onClick={() => void createTicket()}><Send className="size-3.5" />Submit ticket</button></div>{notice && <p role="status" className="text-xs text-muted-foreground">{notice}</p>}</div>;
  if (loading) return <SupportLoading />;
  return <div className="flex min-h-[520px] w-full flex-col overflow-hidden rounded-xl border border-border bg-card"><header className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4"><div className="flex items-center gap-2"><LifeBuoy className="size-4 text-primary" /><div><h1 className="text-base font-semibold">Support tickets</h1><p className="text-xs text-muted-foreground">View your support tickets and replies.</p></div></div><div className="flex items-center gap-2"><button type="button" className={button} onClick={() => void load()} disabled={loading} aria-label="Refresh support tickets"><RefreshCw className={cn("size-3.5", loading && "animate-spin")} />Refresh</button><button className={primary} disabled={busy} onClick={() => { setNotice(""); setTab("new"); }}><Send className="size-3.5" />New ticket</button></div></header><div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(260px,.8fr)_minmax(0,1.4fr)]"><aside className="border-b border-border p-3 lg:border-b-0 lg:border-r"><label className="mb-3 flex items-center gap-2 rounded-lg border border-input px-3"><Search className="size-3.5 text-muted-foreground" /><input aria-label="Search loaded tickets" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search tickets" className="h-9 min-w-0 flex-1 bg-transparent text-xs outline-none" /></label>{loadError ? <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive"><p>We could not load the tickets. Please try again.</p><button type="button" onClick={() => void load()} className="mt-2 font-semibold underline">Retry tickets</button></div> : filtered.map((ticket) => <button key={ticket.id} onClick={() => setSelectedId(ticket.id)} className={cn("mb-1 w-full rounded-lg border p-3 text-left", selectedId === ticket.id ? "border-primary/40 bg-primary/5" : "border-transparent hover:bg-accent")}><div className="flex justify-between gap-2"><span className="text-[10px] text-muted-foreground">Support ticket</span><span className="text-[10px] text-muted-foreground">{ticket.status}</span></div><p className="mt-2 truncate text-sm font-semibold">{ticket.title}</p><p className="mt-1 text-[10px] text-muted-foreground">{ticket.priority} priority</p></button>)}{!loadError && !filtered.length && <p className="p-5 text-center text-xs text-muted-foreground">{hasMore ? "No matching loaded tickets. Load more tickets to continue searching." : "No support tickets found."}</p>}<p className="px-2 py-2 text-[11px] text-muted-foreground">Showing {tickets.length} of {total} tickets{hasMore ? " · Filters apply to loaded tickets" : ""}</p>{pageError && <p role="alert" className="p-2 text-xs text-destructive">More tickets could not be loaded. Refresh the register before continuing.</p>}{hasMore && !loadError && <button type="button" disabled={loadingMore || busy || Boolean(pageError)} className={button} onClick={() => void loadMore()}>{loadingMore ? "Loading more…" : "Load more tickets"}</button>}</aside><main className="flex min-h-0 flex-col p-4">{selected ? <><div className="border-b border-border pb-3"><p className="text-xs text-muted-foreground">Support conversation</p><h2 className="mt-1 text-lg font-semibold">{selected.title}</h2><p className="mt-1 text-xs text-muted-foreground">{selected.description}</p></div><div className="min-h-0 flex-1 space-y-3 overflow-y-auto py-4">{!messagesLoading && !messagesError && <><p className="text-[11px] text-muted-foreground">{conversationCoverage}</p>{canLoadOlder && <button type="button" className={button} disabled={conversation.loadingOlder || busy} onClick={() => void loadOlderMessages()}>{conversation.loadingOlder ? "Loading older messages…" : "Load older messages"}</button>}</>}{messagesLoading ? <p role="status" className="text-xs text-muted-foreground">Loading conversation…</p> : messagesError ? <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive"><p>We could not load this conversation. Please try again.</p><button type="button" onClick={() => { setNotice(""); setMessagesReloadKey((value) => value + 1); }} className="mt-2 font-semibold underline">Retry messages</button></div> : messages.map((message) => <div key={message.id} className="flex gap-2"><span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/10 text-primary"><ShieldCheck className="size-3.5" /></span><div className="rounded-lg border border-border px-3 py-2"><p className="text-xs">{message.message}</p><p className="mt-1 text-[10px] text-muted-foreground">{formatDateTime(message.created_at)}</p></div></div>)}{!messagesLoading && !messagesError && !messages.length && <p className="text-xs text-muted-foreground">No messages yet.</p>}</div>{selectedIsClosed ? <p className="border-t border-border pt-3 text-xs text-muted-foreground">This ticket is {selected.status.toLowerCase()} and can no longer receive replies. Create a new ticket if you need further help.</p> : <div className="flex gap-2 border-t border-border pt-3"><input aria-label="Write a reply" value={draft} disabled={busy} onChange={(event) => setDrafts(current => ({ ...current, [selectedId]: event.target.value }))} onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) void sendMessage(); }} placeholder="Write a reply" className="h-9 min-w-0 flex-1 rounded-lg border border-input bg-background px-3 text-xs" /><button className={primary} disabled={busy || !draft.trim()} onClick={() => void sendMessage()}><MessageSquare className="size-3.5" />Send</button></div>}</> : <div className="grid flex-1 place-items-center text-center"><div><LifeBuoy className="mx-auto size-8 text-muted-foreground/40" /><p className="mt-2 text-sm font-semibold">Select a ticket</p><p className="mt-1 text-xs text-muted-foreground">Create a ticket if you need help.</p></div></div>}</main></div>{notice && <p role="status" className="border-t border-border px-4 py-2 text-xs text-muted-foreground">{notice}</p>}</div>;
}
