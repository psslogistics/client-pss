"use client";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Archive, Building2, Check, ChevronRight, Edit3, MapPin, Plus, RotateCcw, Search, UserRound, X } from "lucide-react";
import Link from "next/link";
import ConfirmationToast, { type ConfirmationToastTone } from "@/components/ui/confirmationToast";
import { cn } from "@/lib/utils";
import type { AddressKind, SavedAddressRecord } from "@/lib/client-operations-data";
import { getPssErrorDetails, pssApi } from "@/lib/pss-api";
import { PincodeLocationHint, usePincodeLocation } from "@/components/ui/pincodeLocation";
import { distinctWarehouseIds, hasVerifiedDelhiveryWarehouse, readExactWarehouse, warehouseBookingHref, type WarehouseRow } from "@/lib/booking-warehouse";
import { clientShipmentReference } from "@/lib/client-shipment-reference";

type Mode = "warehouses" | "ndr" | "exceptions";
const input = "h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none transition placeholder:text-muted-foreground/70 focus:border-primary focus:ring-4 focus:ring-primary/10";
const button = "inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-input px-3 text-xs font-semibold transition hover:bg-accent";
const primary = "inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-primary px-3.5 text-xs font-semibold text-primary-foreground shadow-sm transition hover:bg-primary/90";

function warehouseRecord(row: WarehouseRow): SavedAddressRecord {
  return {
    id: row.id ?? "", name: row.name ?? "", kind: "warehouse", company: "",
    address: { line: row.address ?? "", city: row.city ?? "", state: row.state ?? "", pincode: row.pincode ?? "", country: row.country ?? "India" },
    contact: { name: row.contact_name ?? "", phone: row.phone ?? row.contact ?? "", email: "" },
    default: false, provider: row.provider ?? undefined, providerStatus: row.provider_status ?? undefined,
    providerError: row.provider_error ?? undefined, providerReference: row.provider_reference ?? undefined, providerName: row.provider_name ?? undefined,
  };
}

export default function OperationsManagement({ mode }: { mode: Mode }) {
  if (mode === "warehouses") return <AddressBook />;
  return <LiveCaseQueue mode={mode} />;
}

function LiveCaseQueue({ mode }: { mode: "ndr" | "exceptions" }) {
  const [items, setItems] = useState<Array<Record<string, unknown>>>([]); const [shipments, setShipments] = useState<Array<{ id: string; reference: string }>>([]); const [query, setQuery] = useState(""); const [notice, setNotice] = useState(""); const [open, setOpen] = useState(false); const [draft, setDraft] = useState({ shipment_id: "", reason: "", category: "", title: "", details: "" }); const path = mode === "ndr" ? "/v1/ndr" : "/v1/exceptions";
  const load = useCallback(() => {
    void Promise.allSettled([
      pssApi<{ data: Array<Record<string, unknown>> }>(path),
      pssApi<{ data: Array<Record<string, unknown>> }>("/v1/shipments?limit=50&offset=0"),
    ]).then(([casesResult, shipmentsResult]) => {
      if (casesResult.status === "fulfilled") setItems(casesResult.value.data ?? []);
      else {
        const details = getPssErrorDetails(casesResult.reason, "Operational cases are temporarily unavailable.");
        setNotice(`Operational cases could not be loaded: ${details.message}`);
      }
      if (shipmentsResult.status === "fulfilled") {
        setShipments((shipmentsResult.value.data ?? []).map((row) => ({
          id: String(row.id ?? ""),
          reference: clientShipmentReference(row),
        })).filter((row) => row.id));
      }
    });
  }, [path]);
  useEffect(() => { load(); }, [load]);
  const filtered = items.filter((item) => JSON.stringify(item).toLowerCase().includes(query.toLowerCase().trim()));
  const update = (item: Record<string, unknown>) => { const next = String(item.status ?? "new").toLowerCase() === "resolved" ? "open" : "resolved"; void pssApi(`${path}/${String(item.id)}`, { method: "PATCH", headers: { "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ status: next }) }).then(() => { setNotice("Case updated."); load(); }).catch((error) => setNotice(`Case update failed: ${getPssErrorDetails(error, "The operational case could not be updated.").message}`)); };
  const create = async () => { if (!draft.shipment_id.trim() || (mode === "ndr" ? !draft.reason.trim() : !draft.category.trim() || !draft.title.trim())) { setNotice(mode === "ndr" ? "Shipment and reason are required." : "Shipment, category, and title are required."); return; } try { await pssApi(path, { method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify(mode === "ndr" ? { shipment_id: draft.shipment_id.trim(), reason: draft.reason.trim(), details: draft.details.trim() } : { shipment_id: draft.shipment_id.trim(), category: draft.category.trim(), title: draft.title.trim(), details: draft.details.trim() }) }); setDraft({ shipment_id: "", reason: "", category: "", title: "", details: "" }); setOpen(false); setNotice("Case created."); load(); } catch (error) { setNotice(`Case creation failed: ${getPssErrorDetails(error, "The operational case could not be created.").message}`); } };
  return <div className="w-full space-y-5"><Header eyebrow="Operations" title={mode === "ndr" ? "NDR management" : "Exceptions management"} description="Create, review, and update operational cases." action={<div className="flex gap-2"><button type="button" onClick={load} className={button}><RotateCcw className="size-3.5" /> Refresh</button><button type="button" onClick={() => setOpen(true)} className={primary}><Plus className="size-3.5" /> New case</button></div>} /><div className="rounded-xl border border-border bg-card shadow-xs"><div className="flex gap-3 border-b border-border/70 p-4"><div className="relative flex-1"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><input aria-label="Search cases" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search cases" className={cn(input, "pl-9")} /></div><span className="inline-flex items-center rounded-lg border border-border bg-muted/40 px-3 text-xs text-muted-foreground">{filtered.length} records</span></div><div className="divide-y divide-border/70">{filtered.map((item) => <div key={String(item.id)} className="flex flex-wrap items-center justify-between gap-3 p-4"><div><p className="text-xs font-semibold text-primary">{mode === "ndr" ? "NDR case" : "Exception case"}</p><p className="mt-1 text-sm font-semibold">Shipment {clientShipmentReference(item)}</p><p className="mt-1 text-xs text-muted-foreground">{String(item.reason ?? item.title ?? item.category ?? "Operational case")}</p></div><div className="flex items-center gap-2"><span className="rounded-full border border-border px-2 py-1 text-[10px] font-semibold">{String(item.status ?? "new")}</span><button type="button" className={button} onClick={() => update(item)}>Mark {String(item.status ?? "new").toLowerCase() === "resolved" ? "open" : "resolved"}</button></div></div>)}{!filtered.length && <EmptyState title="No cases found." detail="No cases currently match this view." />}</div></div>{open && <div className="fixed inset-0 z-50 grid place-items-center bg-background/70 p-4" onClick={() => setOpen(false)}><div className="w-full max-w-lg space-y-4 rounded-xl border border-border bg-card p-5 shadow-xl" onClick={(event) => event.stopPropagation()}><div><h2 className="text-base font-semibold">Create {mode === "ndr" ? "NDR case" : "exception"}</h2><p className="mt-1 text-xs text-muted-foreground">Your case will be saved securely.</p></div><select value={draft.shipment_id} onChange={(event) => setDraft((current) => ({ ...current, shipment_id: event.target.value }))} className={input}><option value="">Select shipment</option>{shipments.map((shipment) => <option key={shipment.id} value={shipment.id}>{shipment.reference}</option>)}</select>{mode === "ndr" ? <input value={draft.reason} onChange={(event) => setDraft((current) => ({ ...current, reason: event.target.value }))} placeholder="NDR reason" className={input} /> : <div className="grid gap-3 sm:grid-cols-2"><input value={draft.category} onChange={(event) => setDraft((current) => ({ ...current, category: event.target.value }))} placeholder="Exception category" className={input} /><input value={draft.title} onChange={(event) => setDraft((current) => ({ ...current, title: event.target.value }))} placeholder="Exception title" className={input} /></div>}<textarea value={draft.details} onChange={(event) => setDraft((current) => ({ ...current, details: event.target.value }))} placeholder="Notes or details (optional)" rows={4} className="w-full rounded-lg border border-input bg-background p-3 text-sm" /><div className="flex justify-end gap-2"><button className={button} onClick={() => setOpen(false)}>Cancel</button><button className={primary} onClick={() => void create()}><Check className="size-3.5" />Create case</button></div></div></div>}{notice && <ConfirmationToast message={notice} tone={operationalNoticeTone(notice)} onClose={() => setNotice("")} />}</div>;
}

function AddressBook() {
  const kind: AddressKind = "warehouse"; const [recordsByKind, setRecordsByKind] = useState<Record<AddressKind, SavedAddressRecord[]>>({ warehouse: [], consignor: [], consignee: [] }); const records = recordsByKind[kind]; const [query, setQuery] = useState(""); const [view, setView] = useState<"card" | "list">("card"); const [editing, setEditing] = useState<SavedAddressRecord | null>(null); const [notice, setNotice] = useState("");
  const [focusedWarehouse, setFocusedWarehouse] = useState(false);
  const verifyingIds = useRef(new Set<string>());
  const deletingIds = useRef(new Set<string>());
  useEffect(() => {
    const controller = new AbortController();
    const requestedId = new URLSearchParams(window.location.search).get("warehouse_id");
    const run = async () => {
      try {
        const focused = requestedId ? await readExactWarehouse(pssApi, requestedId, controller.signal) : null;
        const rows = requestedId ? (focused ? [focused] : []) : (await pssApi<{ data: WarehouseRow[] }>("/v1/warehouses", { cache: "no-store", signal: controller.signal })).data ?? [];
        if (controller.signal.aborted) return;
        setFocusedWarehouse(Boolean(requestedId));
        setRecordsByKind((current) => ({ ...current, warehouse: distinctWarehouseIds(rows.map(warehouseRecord)) }));
        if (requestedId && !focused) setNotice("The selected pickup warehouse is no longer available.");
      } catch (error) {
        if (controller.signal.aborted) return;
        setFocusedWarehouse(Boolean(requestedId));
        setNotice(`Warehouses could not be loaded: ${getPssErrorDetails(error, "temporarily unavailable").message}`);
      }
    };
    void run();
    return () => controller.abort();
  }, []);
  const filtered = useMemo(() => records.filter((record) => !record.archived && [record.name, record.company, record.address.city, record.address.state, record.address.pincode].join(" ").toLowerCase().includes(query.trim().toLowerCase())), [records, query]);
  const save = async (record: SavedAddressRecord) => {
    const existing = records.some((item) => item.id === record.id);
    const path = existing ? `/v1/warehouses/${encodeURIComponent(record.id)}` : "/v1/warehouses";
    const payload = { name: record.name, address: record.address.line, city: record.address.city, state: record.address.state, pincode: record.address.pincode, contact_name: record.contact.name, contact: record.contact.phone };
    let persistedId: string;
    try {
      const result = await pssApi<{ data?: { id?: string } }>(path, {
        method: existing ? "PATCH" : "POST", headers: { "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify(payload),
      });
      persistedId = existing ? record.id : result.data?.id ?? "";
    } catch (error) {
      setNotice(`Warehouse save failed: ${getPssErrorDetails(error, "The warehouse could not be saved.").message}`);
      return;
    }
    setEditing(null);
    if (!persistedId) {
      setNotice("Warehouse saved, but its record could not be identified. Reload Warehouses before booking.");
      return;
    }
    const unverifiedSnapshot = { ...record, id: persistedId, providerStatus: undefined, providerError: undefined, providerReference: undefined, providerName: undefined };
    setRecordsByKind((current) => ({ ...current, warehouse: distinctWarehouseIds([...current.warehouse, unverifiedSnapshot]) }));
    try {
      const row = await readExactWarehouse(pssApi, persistedId);
      if (!row) throw new Error("Warehouse not returned");
      const saved = warehouseRecord(row);
      setRecordsByKind((current) => ({ ...current, warehouse: distinctWarehouseIds([...current.warehouse, saved]) }));
      setNotice(isProviderReady(saved) ? `${saved.name} saved and ready for Delhivery booking.` : `${saved.name} saved. Verify it with Delhivery before booking.`);
    } catch {
      setNotice("Warehouse saved. Reload before booking to confirm its current Delhivery verification status.");
    }
  };
  const archive = (record: SavedAddressRecord) => {
    if (deletingIds.current.has(record.id)) return;
    if (!window.confirm("Delete warehouse “" + record.name + "”? It will no longer be available for new bookings and pickups. This cannot be undone in this panel.")) return;
    deletingIds.current.add(record.id);
    const path = kind === "warehouse" ? `/v1/warehouses/${encodeURIComponent(record.id)}` : `/v1/addresses/${encodeURIComponent(record.id)}`;
    void pssApi(path, { method: "DELETE", headers: { "Idempotency-Key": crypto.randomUUID() } }).then(() => {
      setRecordsByKind((current) => ({ ...current, [kind]: current[kind].filter((item) => item.id !== record.id) }));
      setNotice(`${record.name} deleted.`);
    }).catch((error) => setNotice(`Address deletion failed: ${getPssErrorDetails(error, "The address could not be deleted.").message}`)).finally(() => deletingIds.current.delete(record.id));
  };
  const verifyWarehouse = async (record: SavedAddressRecord) => {
    // Do not issue a second provider registration while this exact ID is pending.
    if (record.kind !== "warehouse" || isProviderReady(record) || verifyingIds.current.has(record.id)) return;
    verifyingIds.current.add(record.id);
    setNotice(`Checking ${record.name} with Delhivery…`);
    let verificationFailure: string | undefined;
    try {
      await pssApi(`/v1/warehouses/${encodeURIComponent(record.id)}/verify`, { method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() } });
    } catch (error) {
      const details = getPssErrorDetails(error, "Delhivery verification could not be completed.");
      verificationFailure = details.message + (details.requestId && /^[A-Za-z0-9_-]{1,128}$/.test(details.requestId) ? ` Support reference: ${details.requestId}.` : "");
    }
    try {
      const row = await readExactWarehouse(pssApi, record.id);
      if (!row) throw new Error("Warehouse not returned");
      const saved = warehouseRecord(row);
      setRecordsByKind((current) => ({ ...current, warehouse: current.warehouse.map((item) => item.id === saved.id ? saved : item) }));
      setNotice(isProviderReady(saved)
        ? `${saved.name} is ready for Delhivery booking.`
        : verificationFailure
          ? `Provider verification did not complete: ${verificationFailure}`
          : `${saved.name} is still awaiting Delhivery verification.`);
    } catch {
      setNotice(verificationFailure ? `Provider verification did not complete: ${verificationFailure}` : "Verification was requested. Reload Warehouses to confirm the current status before booking.");
    } finally {
      verifyingIds.current.delete(record.id);
    }
  };
  const makeNew = () => setEditing({ id: `${kind}-${Date.now()}`, name: "", kind, company: "", address: { line: "", city: "", state: "", pincode: "", country: "India" }, contact: { name: "", phone: "", email: "" }, default: false });
  const readyCount = records.filter((record) => !record.archived && isProviderReady(record)).length;
  return <div className="w-full space-y-4"><Header eyebrow="Facilities" title="Warehouse management" description="Manage pickup and return warehouses used by Booking and Pickup." action={<button type="button" onClick={makeNew} className={primary}><Plus className="size-3.5" /> Add warehouse</button>} />{focusedWarehouse && <p className="text-xs">Showing the pickup warehouse from the booking draft. <Link href="/dashboard/warehouseManagement" className="font-semibold underline">View all warehouses</Link></p>}<div className="flex flex-col gap-3 sm:flex-row"><div className="relative flex-1"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><input aria-label="Search warehouses" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search by name, company, city, or PIN…" className={cn(input, "pl-9")} /></div><span className="inline-flex h-10 items-center rounded-md border border-border bg-muted/40 px-3 text-xs text-muted-foreground">{filtered.length} warehouse{filtered.length === 1 ? "" : "s"} · {readyCount} ready for Delhivery booking</span><div className="inline-flex h-10 rounded-md border border-border bg-background p-1" role="group" aria-label="Warehouse view"><button type="button" aria-pressed={view === "card"} onClick={() => setView("card")} className={cn("rounded px-2.5 text-xs font-semibold transition", view === "card" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent")}>Card</button><button type="button" aria-pressed={view === "list"} onClick={() => setView("list")} className={cn("rounded px-2.5 text-xs font-semibold transition", view === "list" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent")}>List</button></div></div>{view === "card" ? <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{filtered.map((record) => <AddressCard key={record.id} record={record} edit={() => setEditing(record)} archive={() => archive(record)} verify={() => verifyWarehouse(record)} />)}{!filtered.length && <EmptyState title="No warehouses found" detail="Add a warehouse to reuse it for Booking and Pickup." />}</div> : <AddressList records={filtered} edit={(record) => setEditing(record)} archive={archive} verify={verifyWarehouse} />}{editing && <AddressForm record={editing} close={() => setEditing(null)} save={save} />}{notice && <ConfirmationToast message={notice} tone={operationalNoticeTone(notice)} onClose={() => setNotice("")} />}</div>;
}
function isProviderReady(record: SavedAddressRecord) { return record.kind !== "warehouse" || hasVerifiedDelhiveryWarehouse({ provider: record.provider, provider_status: record.providerStatus, provider_reference: record.providerReference, provider_name: record.providerName }); }
function providerStatusLabel(record: SavedAddressRecord) { if (record.kind !== "warehouse") return null; if (isProviderReady(record)) return <span className="rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">Ready for Delhivery booking</span>; if (record.providerStatus === "pending") return <span className="rounded-full border border-amber-500/20 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">Provider verification pending</span>; if (record.providerStatus === "failed") return <span title={record.providerError || undefined} className="rounded-full border border-destructive/20 bg-destructive/10 px-2 py-0.5 text-[10px] font-semibold text-destructive">Provider verification failed</span>; return <span className="rounded-full border border-border bg-muted/40 px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">Not ready for booking</span>; }
function PickupAddressLink({ record }: { record: SavedAddressRecord }) { return <Link href={`/dashboard/pickupRequests?pickup_location_id=${encodeURIComponent(record.id)}`} className="inline-flex items-center gap-1 rounded-lg px-2 py-2 text-[11px] font-semibold text-primary hover:bg-accent">Use in pickup <ChevronRight className="size-3" /></Link>; }
function BookingAddressLink({ record }: { record: SavedAddressRecord }) { return isProviderReady(record) ? <Link href={warehouseBookingHref(record.id)} className="inline-flex items-center gap-1 rounded-lg px-2 py-2 text-[11px] font-semibold text-primary hover:bg-accent">Use in booking <ChevronRight className="size-3" /></Link> : <span title={record.providerError || "Delhivery has not verified this pickup location yet."} className="inline-flex items-center gap-1 rounded-lg px-2 py-2 text-[11px] font-semibold text-muted-foreground">Booking unavailable</span>; }
function AddressCard({ record, edit, archive, verify }: { record: SavedAddressRecord; edit: () => void; archive: () => void; verify: () => void }) { return <article className="rounded-xl border border-border bg-card p-4 shadow-xs"><div className="flex items-start justify-between gap-3"><div className="flex items-start gap-3"><div className="grid size-9 place-items-center rounded-xl bg-primary/10 text-primary"><Building2 className="size-4" /></div><div><div className="flex flex-wrap items-center gap-2"><h2 className="text-sm font-semibold">{record.name || "Unnamed warehouse"}</h2>{record.default && <span className="rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">Default</span>}{providerStatusLabel(record)}</div><p className="mt-1 text-xs text-muted-foreground">{record.company || "No company name"}</p>{record.providerName && <p className="mt-1 text-[11px] text-muted-foreground">Delhivery facility: {record.providerName}</p>}</div></div><div className="flex gap-1"><button type="button" onClick={edit} aria-label={`Edit ${record.name}`} className="rounded-lg p-2 text-muted-foreground hover:bg-accent hover:text-foreground"><Edit3 className="size-3.5" /></button><button type="button" onClick={archive} aria-label={`Delete warehouse ${record.name}`} className="rounded-lg p-2 text-muted-foreground hover:bg-accent hover:text-foreground"><Archive className="size-3.5" /></button></div></div><div className="mt-4 rounded-lg border border-border bg-muted/30 p-3 text-xs"><p className="flex items-start gap-2 font-medium"><MapPin className="mt-0.5 size-3.5 shrink-0 text-primary" />{record.address.line}, {record.address.city}, {record.address.state} — {record.address.pincode}</p><p className="mt-2 flex items-center gap-2 text-muted-foreground"><UserRound className="size-3.5 shrink-0" />{record.contact.name || "No contact"} · {record.contact.phone || "No phone"}</p></div><div className="mt-3 flex flex-wrap items-center justify-end gap-1 text-[11px] text-muted-foreground"><span className="mr-auto">Pickup and return warehouse</span>{!isProviderReady(record) && <button type="button" onClick={verify} className="inline-flex items-center gap-1 rounded-lg px-2 py-2 text-[11px] font-semibold text-primary hover:bg-accent"><RotateCcw className="size-3" /> Verify with Delhivery</button>}<BookingAddressLink record={record} /><PickupAddressLink record={record} /></div></article>; }
function AddressList({ records, edit, archive, verify }: { records: SavedAddressRecord[]; edit: (record: SavedAddressRecord) => void; archive: (record: SavedAddressRecord) => void; verify: (record: SavedAddressRecord) => void }) { return <div className="overflow-hidden rounded-xl border border-border bg-card shadow-xs"><div className="divide-y divide-border/70">{records.map((record) => <div key={record.id} className="flex flex-wrap items-center justify-between gap-3 p-4 transition hover:bg-muted/20"><div className="flex min-w-0 items-start gap-3"><div className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><Building2 className="size-4" /></div><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h2 className="truncate text-sm font-semibold">{record.name || "Unnamed warehouse"}</h2>{record.default && <span className="rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">Default</span>}{providerStatusLabel(record)}</div><p className="mt-1 truncate text-xs text-muted-foreground">{record.address.line}, {record.address.city}, {record.address.state} — {record.address.pincode}</p><p className="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground"><UserRound className="size-3 shrink-0" />{record.contact.name || "No contact"} · {record.contact.phone || "No phone"}</p></div></div><div className="flex flex-wrap items-center gap-1"><span className="hidden rounded-full border border-border bg-muted/30 px-2 py-1 text-[10px] text-muted-foreground sm:inline-flex">Pickup and return warehouse</span>{!isProviderReady(record) && <button type="button" onClick={() => verify(record)} className="inline-flex items-center gap-1 rounded-lg px-2 py-2 text-[11px] font-semibold text-primary hover:bg-accent"><RotateCcw className="size-3" /> Verify with Delhivery</button>}<BookingAddressLink record={record} /><PickupAddressLink record={record} /><button type="button" onClick={() => edit(record)} aria-label={`Edit ${record.name}`} className="rounded-lg p-2 text-muted-foreground hover:bg-accent hover:text-foreground"><Edit3 className="size-3.5" /></button><button type="button" onClick={() => archive(record)} aria-label={`Delete warehouse ${record.name}`} className="rounded-lg p-2 text-muted-foreground hover:bg-accent hover:text-foreground"><Archive className="size-3.5" /></button></div></div>)}{!records.length && <EmptyState title="No warehouses found" detail="Add a warehouse to reuse it for Booking and Pickup." />}</div></div>; }
function AddressForm({ record, close, save }: { record: SavedAddressRecord; close: () => void; save: (record: SavedAddressRecord) => Promise<void> }) { const [form, setForm] = useState(record); const [submitted, setSubmitted] = useState(false); const nameRef = useRef<HTMLInputElement>(null); const lineRef = useRef<HTMLInputElement>(null); const pinRef = useRef<HTMLInputElement>(null); const [pending, setPending] = useState(false); const saving = useRef(false); const errors = { name: !form.name.trim(), line: !form.address.line.trim(), pin: !/^\d{6}$/.test(form.address.pincode) }; const safeClose = () => { if (!saving.current) close(); }; const submit = async () => { setSubmitted(true); if (saving.current) return; if (Object.values(errors).some(Boolean)) { (errors.name ? nameRef : errors.line ? lineRef : pinRef).current?.focus(); return; } saving.current = true; setPending(true); try { await save(form); } finally { saving.current = false; setPending(false); } }; const pincodeLocation = usePincodeLocation(form.address.pincode); const update = (path: string, value: string | boolean) => setForm((current) => path.startsWith("address.") ? { ...current, address: { ...current.address, [path.split(".")[1]]: value as string } } : path.startsWith("contact.") ? { ...current, contact: { ...current.contact, [path.split(".")[1]]: value as string } } : { ...current, [path]: value }); return <div className="fixed inset-0 z-50 grid place-items-center bg-background/60 p-4 backdrop-blur-sm" onClick={safeClose}><div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-border bg-popover p-5 shadow-2xl" onClick={(event) => event.stopPropagation()}><div className="flex items-start justify-between"><div><h2 className="text-base font-semibold">{record.name ? "Edit warehouse" : "Add warehouse"}</h2><p className="mt-1 text-xs text-muted-foreground">This warehouse can be reused in Booking and Pickup.</p></div><button type="button" onClick={safeClose} disabled={pending} className="rounded-lg p-1.5 text-muted-foreground hover:bg-accent"><X className="size-4" /></button></div><div className="mt-5 grid gap-3 sm:grid-cols-2"><Field label="Warehouse name" inputRef={nameRef} error={submitted && errors.name ? "Enter the warehouse name." : undefined} value={form.name} onChange={(value) => update("name", value)} /><Field label="Contact name" value={form.contact.name} onChange={(value) => update("contact.name", value)} /><Field label="Phone" value={form.contact.phone} onChange={(value) => update("contact.phone", value)} /><Field label="Address line" inputRef={lineRef} error={submitted && errors.line ? "Enter the warehouse address." : undefined} value={form.address.line} onChange={(value) => update("address.line", value)} className="sm:col-span-2" /><Field label="City" value={form.address.city} onChange={(value) => update("address.city", value)} /><Field label="State" value={form.address.state} onChange={(value) => update("address.state", value)} /><div><Field label="PIN code" inputRef={pinRef} error={submitted && errors.pin ? "Enter a six-digit PIN code." : undefined} value={form.address.pincode} onChange={(value) => update("address.pincode", value.replace(/\D/g, "").slice(0, 6))} /><PincodeLocationHint location={pincodeLocation.location} lookupState={pincodeLocation.lookupState} /></div><p className="text-xs text-muted-foreground">Country: India</p></div><div className="mt-5 flex justify-end gap-2"><button type="button" onClick={safeClose} disabled={pending} className={button}>Cancel</button><button type="button" disabled={pending} onClick={() => void submit()} className={cn(primary, "disabled:opacity-50")}>{pending ? "Saving…" : "Save warehouse"}</button></div></div></div>; }
function Field({ label, value, onChange, error, inputRef, className = "" }: { label: string; value: string; onChange: (value: string) => void; error?: string; inputRef?: React.Ref<HTMLInputElement>; className?: string }) { const errorId = useId(); return <label className={cn("grid gap-1.5 text-xs font-semibold text-muted-foreground", className)}>{label}<input ref={inputRef} aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined} value={value} onChange={(event) => onChange(event.target.value)} className={input} />{error && <span id={errorId} role="alert" className="text-destructive">{error}</span>}</label>; }

// Only acknowledged successes are green; ambiguous provider outcomes remain visible.
function operationalNoticeTone(message: string): ConfirmationToastTone {
  if (/failed:|could not be loaded|did not complete|required\./i.test(message)) return "error";
  if (/^Checking /.test(message)) return "info";
  if (/^Case (created|updated)\.$| saved and ready for Delhivery booking\.$| is ready for Delhivery booking\.$| deleted\.$/.test(message)) return "success";
  return "warning";
}
function Header({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action: React.ReactNode }) { return <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border/70 pb-4"><div><p className="text-[10px] font-bold uppercase tracking-[0.2em] text-primary">{eyebrow}</p><h1 className="mt-1 text-xl font-semibold tracking-tight">{title}</h1><p className="mt-1 text-xs text-muted-foreground">{description}</p></div><div className="flex items-center gap-2"><span className="hidden items-center gap-1.5 rounded-md border border-border bg-muted/30 px-2.5 py-2 text-[11px] font-medium text-muted-foreground sm:inline-flex"><span className="size-1.5 rounded-full bg-emerald-500" /> Live</span>{action}</div></div>; }
function EmptyState({ title, detail }: { title: string; detail: string }) { return <div className="col-span-full px-5 py-14 text-center"><MapPin className="mx-auto size-6 text-muted-foreground/50" /><p className="mt-2 text-sm font-semibold">{title}</p><p className="mt-1 text-xs text-muted-foreground">{detail}</p></div>; }
