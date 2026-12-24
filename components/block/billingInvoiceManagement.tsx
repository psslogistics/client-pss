"use client";
import { recordedChargeableWeightKg, recordedWeightLabel } from "@/lib/recorded-shipment-weight";
import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarClock, Download, FileText, RefreshCw } from "lucide-react";
import { getPssErrorDetails, pssApi } from "@/lib/pss-api";
import { downloadInvoicePdf, type InvoicePdfRecord } from "@/lib/invoice-pdf";
import { statementInvoiceNumber } from "@/lib/invoice-contract";
import { downloadBillingExport, type BillingExportRecord } from "@/lib/billing-export";
import { SkeletonKpi, SkeletonTable } from "@/components/ui/skeleton";
import { formatBillingDate, indiaBillingRange } from "@/lib/billing-date";
import { billingTotals, isFinanceReviewRecord, readFinanceRegister } from "@/lib/finance-contract";
import { clientShipmentReference } from "@/lib/client-shipment-reference";
import { createClient } from "@/lib/supabase/client";

const money = (value: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
type RecordRow = InvoicePdfRecord & BillingExportRecord;
const shipmentInvoiceNumber = (row: RecordRow) => isFinanceReviewRecord(row) ? "Needs finance review" : statementInvoiceNumber(row);
const shipmentReference = (row: RecordRow) => isFinanceReviewRecord(row) ? (row.linked_shipment_id == null ? "Unlinked shipment record" : "Provider reference pending") : clientShipmentReference(row, "Pending reference");

export default function BillingInvoiceManagement() {
  const [records, setRecords] = useState<RecordRow[]>([]); const [notice, setNotice] = useState(""); const [loadError, setLoadError] = useState(""); const [loading, setLoading] = useState(true); const [exportingDays, setExportingDays] = useState<number | null>(null);
  const generation = useRef(0);
  const exportGeneration = useRef(0);
  const exportLock = useRef(false);
  const loadedActor = useRef<string | null>(null);
  const load = () => {
    const request = ++generation.current;
    loadedActor.current = null;
    setLoading(true); setLoadError("");
    void (async () => {
      const auth = createClient().auth;
      const actor = (await auth.getSession()).data.session?.user.id;
      if (!actor) throw new Error("Your session has expired. Please sign in again.");
      const result = await pssApi<unknown>("/v1/billing", { cache: "no-store", expectedUserId: actor });
      const rows = readFinanceRegister<RecordRow>(result, "billing");
      if ((await auth.getSession()).data.session?.user.id !== actor) throw new Error("Your account changed. Reopen this workspace.");
      if (request === generation.current) { loadedActor.current = actor; setRecords(rows); setNotice(""); }
    })().catch((error) => {
      if (request !== generation.current) return;
      const details = getPssErrorDetails(error, "Billing records are temporarily unavailable.");
      const message = `Billing records could not be loaded: ${details.message}`;
      setLoadError(message); setNotice(message);
    }).finally(() => { if (request === generation.current) setLoading(false); });
  };
  const exportRange = async (days: number) => {
    if (exportLock.current) return;
    exportLock.current = true;
    const request = ++exportGeneration.current;
    const now = new Date();
    const period = indiaBillingRange(days, now);
    setExportingDays(days); setNotice(`Preparing the last ${days} days of billing…`);
    try {
      const auth = createClient().auth;
      const actor = (await auth.getSession()).data.session?.user.id;
      if (!actor) throw new Error("Your session has expired. Please sign in again.");
      const params = new URLSearchParams({ start_at: period.startAt, end_before: period.endBefore });
      const result = await pssApi<{ data: RecordRow[]; applied_range?: { start_at: string; end_before: string } }>(`/v1/billing?${params.toString()}`, { cache: "no-store", expectedUserId: actor });
      if (request !== exportGeneration.current) return;
      if ((await auth.getSession()).data.session?.user.id !== actor) throw new Error("Your account changed. No statement was downloaded.");
      if (request !== exportGeneration.current) return;
      if (result.applied_range?.start_at !== period.startAt || result.applied_range?.end_before !== period.endBefore) throw new Error("The server did not confirm the requested dates. No statement was downloaded.");
      const rows = readFinanceRegister<RecordRow>(result, "billing").filter((row) => !isFinanceReviewRecord(row));
      if (!rows.length) { setNotice(`No confirmed billing records found from ${period.start} to ${period.end}. Records without a linked provider reference require finance review.`); return; }
      downloadBillingExport(rows, days, now);
      setNotice(`Downloaded the ${rows.length}-shipment billing ZIP for ${period.start} to ${period.end}, containing the XLSX and billing statement PDF. The PDF is not a tax invoice.`);
    } catch (error) {
      if (request === exportGeneration.current) setNotice(`Billing export failed: ${getPssErrorDetails(error, "The billing export could not be completed.").message}`);
    } finally {
      if (request === exportGeneration.current) { exportLock.current = false; setExportingDays(null); }
    }
  };
  const invoiceRecord = (row: RecordRow): InvoicePdfRecord => ({ ...row, service_description: row.shipment_description, origin: row.shipment_origin, destination: row.shipment_destination, consignor: row.shipment_origin_address?.name as string | undefined, consignee: row.shipment_consignee, weight_kg: row.total_weight_kg });
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { load(); return () => { generation.current++; exportGeneration.current++; loadedActor.current = null; exportLock.current = false; }; }, []); const financeSummary = useMemo(() => billingTotals(records), [records]); const spend = financeSummary.total;
  return <div className="w-full space-y-5"><header className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">Billing</p><h1 className="mt-1 text-2xl font-semibold tracking-tight">Shipment billing and statements</h1><p className="mt-1 text-sm text-muted-foreground">Billing records and shipment calculation history. Downloaded PDFs are statements, not tax invoices.</p></div><button disabled={loading} className="inline-flex h-9 items-center gap-2 rounded-lg border border-input px-3 text-xs font-semibold disabled:opacity-50" onClick={load}><RefreshCw className="size-3.5" />{loading ? "Loading…" : "Refresh"}</button></header><div className="grid gap-3 md:grid-cols-3">{loading ? <><SkeletonKpi /><SkeletonKpi /><SkeletonKpi /></> : <><Kpi label="Total billed" value={loadError ? "—" : money(spend)} detail={loadError ? "Unavailable" : `${financeSummary.billableCount} confirmed billable records`} /><Kpi label="Pending records" value={loadError ? "—" : String(financeSummary.pendingCount)} detail={loadError ? "Unavailable" : "Requires finance review"} /><Kpi label="Finance review" value={loadError ? "—" : String(financeSummary.reviewCount)} detail={loadError ? "Unavailable" : financeSummary.reviewCount ? `${money(financeSummary.reviewAmount)} requires review` : "No records require review"} /></>}</div><section className="rounded-xl border border-border bg-card p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-sm font-semibold">Download billing statement</h2><p className="mt-1 text-xs text-muted-foreground">Downloads a consolidated billing statement PDF and supporting XLSX in one ZIP. The PDF is not a tax invoice; records without a linked provider reference are excluded until finance review.</p></div><div className="flex flex-wrap gap-2">{[15, 30, 60, 90].map((days) => <button key={days} type="button" disabled={exportingDays !== null} onClick={() => void exportRange(days)} className="inline-flex items-center gap-1.5 rounded-lg border border-input px-3 py-2 text-xs font-semibold hover:bg-muted disabled:cursor-wait disabled:opacity-60"><Download className="size-3.5" />{exportingDays === days ? "Preparing…" : `${days} days`}</button>)}</div></div></section><section className="overflow-hidden rounded-xl border border-border bg-card"><div className="border-b border-border p-4"><h2 className="text-sm font-semibold">Billing records</h2></div>{loading ? <SkeletonTable rows={6} columns={8} /> : loadError ? <div className="grid min-h-[200px] place-items-center p-6 text-center"><p className="text-sm text-muted-foreground">We could not load the billing totals. Please try again.</p><button type="button" onClick={load} className="mt-3 rounded-lg border border-destructive/30 px-3 py-2 text-xs font-semibold text-destructive hover:bg-destructive/10">Retry billing</button></div> : records.length ? <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-xs"><thead className="bg-muted/40 text-[10px] uppercase tracking-wider text-muted-foreground"><tr>{["Statement reference", "Shipment", "Amount", "Recorded chargeable weight", "Status", "Due", "Created", "PDF"].map((label) => <th key={label} className="px-4 py-3">{label}</th>)}</tr></thead><tbody className="divide-y divide-border/70">{records.map((row) => { const review = isFinanceReviewRecord(row); return <tr key={row.id}><td className="px-4 py-3 font-semibold">{shipmentInvoiceNumber(row)}</td><td className="px-4 py-3">{shipmentReference(row)}</td><td className="px-4 py-3 font-semibold">{money(Number(row.amount || 0))}</td><td className="px-4 py-3">{recordedWeightLabel(recordedChargeableWeightKg(row), "—")}</td><td className="px-4 py-3">{review ? "Finance review" : row.status}</td><td className="px-4 py-3">{formatBillingDate(row.due_date, "—")}</td><td className="px-4 py-3">{formatBillingDate(row.created_at, "—")}</td><td className="px-4 py-3">{review ? <span className="text-muted-foreground">Unavailable until confirmed</span> : <button type="button" className="inline-flex items-center gap-1.5 rounded-lg border border-input px-2.5 py-1.5 text-[11px] font-semibold hover:bg-muted" onClick={() => { void (async () => {
  const request = generation.current;
  const actor = loadedActor.current;
  if (!actor || (await createClient().auth.getSession()).data.session?.user.id !== actor || request !== generation.current) { setNotice("Your account or billing records changed. Refresh before downloading."); return; }
  setNotice(`Generating ${shipmentInvoiceNumber(row)} billing statement…`);
  downloadInvoicePdf(invoiceRecord(row));
  setNotice(`${shipmentInvoiceNumber(row)} billing statement PDF downloaded. It is not a tax invoice.`);
})().catch((error) => setNotice(`Billing statement could not be downloaded: ${getPssErrorDetails(error, "Please refresh and try again.").message}`)); }}><FileText className="size-3.5" />Download statement</button>}</td></tr>; })}</tbody></table></div> : <div className="grid min-h-[200px] place-items-center p-6 text-center"><FileText className="size-7 text-muted-foreground/40" /><p className="mt-2 text-sm">No billing records found.</p></div>}</section>{notice && !loadError && <p role="status" className="text-xs text-muted-foreground">{notice}</p>}{loadError && <p role="alert" className="text-xs text-destructive">{loadError}</p>}</div>;
}
function Kpi({ label, value, detail }: { label: string; value: string; detail: string }) { return <div className="rounded-xl border border-border bg-card p-5"><CalendarClock className="size-5 text-primary" /><p className="mt-3 text-xs text-muted-foreground">{label}</p><p className="mt-1 text-2xl font-semibold">{value}</p><p className="mt-3 text-xs text-muted-foreground">{detail}</p></div>; }
