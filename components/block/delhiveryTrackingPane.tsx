"use client";

import { shipmentPaymentLabel, shipmentServiceLabel } from "@/lib/tracking-metadata";
import { positiveRecordedKg, recordedWeightLabel } from "@/lib/recorded-shipment-weight";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileCheck2,
  LifeBuoy,
  MapPin,
  Package,
  ReceiptText,
  RefreshCw,
  Search,
  Truck,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { formatDate as formatClientDate, formatDateTime as formatClientDateTime } from "@/lib/date-format";
import { getPssErrorDetails, pssApi, pssApiFile } from "@/lib/pss-api";
import { mergeProviderPdfs } from "@/lib/merge-pdf";
import { clientShipmentIdentity } from "@/lib/shipment-identity";
import { isProviderArtifactFilename } from "@/lib/document-classification";
import { SkeletonProvider } from "@/components/ui/skeleton";
import { DelhiveryLabelMenu } from "@/components/block/delhiveryLabelMenu";

type Status = "Booked" | "Picked up" | "In transit" | "Out for delivery" | "Delivered" | "Delayed" | "Exception" | "Returned" | "Cancelled";
type TrackingEvent = { title: string; description: string; location: string; eventTime: string; status: Status; source?: string };
type ShipmentDocument = { id: string; original_filename: string; content_type?: string; file_size_bytes?: number };
type Shipment = {
  id: string;
  pssReference: string;
  orderReference: string;
  lookup: string[];
  reference: string;
  referenceLabel: string;
  lrNumber?: string;
  masterAwb?: string;
  trackingNumber?: string;
  providerReference?: string;
  boxAwbs: string[];
  provider: string;
  status: Status;
  pieces: number;
  weight: string;
  overrideWeight?: string;
  origin: string;
  pickupAddress: string;
  consignor: string;
  destination: string;
  deliveryAddress: string;
  consignee: string;
  createdAt: string;
  updatedAt: string;
  edd: string;
  dimensions: string;
  productDescription: string;
  paymentMode: string;
  serviceType: string;
  invoiceValue: string;
  ewayBills: string;
  events: TrackingEvent[];
  providerSyncStatus?: string;
  pickupReference?: string;
  providerBookingId?: string;
  providerPickupId?: string;
  invoiceNumber?: string;
};

const addressName = (value: unknown) => {
  if (!value) return "";
  if (typeof value === "object" && !Array.isArray(value)) return String((value as Record<string, unknown>).name ?? "").trim();
  if (typeof value !== "string" || !value.trim()) return "";
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? String((parsed as Record<string, unknown>).name ?? "").trim() : "";
  } catch { return ""; }
};

const addressText = (value: unknown, fallback: unknown) => {
  if (typeof value === "string" && value.trim()) {
    try { return addressText(JSON.parse(value) as unknown, fallback); } catch { return value.trim(); }
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const item = value as Record<string, unknown>;
    const parts = [item.line, item.address_line1, item.address_line2, item.address, item.landmark, item.locality, item.city, item.state, item.pincode ?? item.pin_code]
      .map((part) => String(part ?? "").trim()).filter(Boolean);
    const uniqueParts = parts.filter((part, index) => parts.findIndex((candidate) => candidate.toLowerCase() === part.toLowerCase()) === index);
    if (uniqueParts.length) return uniqueParts.join(", ");
  }
  return String(fallback ?? "").trim() || "Not provided";
};

const normalizeStatus = (value: unknown): Status => {
  const key = String(value ?? "booked").trim().toLowerCase().replaceAll("-", "_").replaceAll(" ", "_");
  const map: Record<string, Status> = { booked: "Booked", pending: "Booked", manifested: "Booked", picked_up: "In transit", pickedup: "In transit", in_transit: "In transit", intransit: "In transit", out_for_delivery: "Out for delivery", delivered: "Delivered", delayed: "Delayed", exception: "Exception", returned: "Returned", rto: "Returned", cancelled: "Cancelled", canceled: "Cancelled" };
  return map[key] ?? "Booked";
};

const parseBoxAwbs = (value: unknown) => {
  if (Array.isArray(value)) return value.map(String).map((item) => item.trim()).filter(Boolean);
  if (typeof value !== "string" || !value.trim()) return [];
  try { const parsed = JSON.parse(value) as unknown; return Array.isArray(parsed) ? parsed.map(String).map((item) => item.trim()).filter(Boolean) : []; } catch { return []; }
};

const formatDimensions = (value: unknown) => {
  let parsed = value;
  if (typeof value === "string" && value.trim()) {
    try { parsed = JSON.parse(value) as unknown; } catch { return value; }
  }
  if (!Array.isArray(parsed)) return "Not provided";
  const groups = parsed.flatMap((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const group = item as Record<string, unknown>;
    const length = Number(group.length);
    const width = Number(group.width ?? group.breadth);
    const height = Number(group.height);
    const quantity = Number(group.quantity ?? group.boxCount ?? group.box_count ?? 1);
    if (![length, width, height, quantity].every((number) => Number.isFinite(number) && number > 0)) return [];
    return [`${length} × ${width} × ${height} cm${quantity > 1 ? ` · ${quantity} boxes` : ""}`];
  });
  return groups.join(" · ") || "Not provided";
};

const formatDate = (value: string) => formatClientDate(value);
const formatDateTime = (value: string) => formatClientDateTime(value);

const customerEventDescription = (rawStatus: unknown, description: unknown) => {
  const value = String(description ?? "").trim();
  if (String(rawStatus ?? "").trim().toLowerCase().replaceAll("-", "_").replaceAll(" ", "_") === "manifested" && /^ready to ship$/i.test(value)) return "Shipment manifested by courier";
  return value || "Tracking event received";
};

const customerEventTitle = (rawStatus: unknown, description: unknown) => {
  const key = String(rawStatus ?? "").trim().toLowerCase().replaceAll("-", "_").replaceAll(" ", "_");
  if (key === "manifested" || /manifested|manifest/i.test(key) || /manifested|manifest/i.test(String(description ?? "")) || /^ready to ship$/i.test(String(description ?? "").trim())) return "Manifested";
  return normalizeStatus(rawStatus);
};

const podBase64 = (value: unknown): string[] => {
  if (!value) return [];
  if (Array.isArray(value)) return value.flatMap(podBase64);
  if (typeof value !== "object") return [];
  const record = value as Record<string, unknown>;
  const direct = ["content_base64", "base64", "data"].flatMap((key) => typeof record[key] === "string" ? [record[key] as string] : []);
  return direct.length ? direct : Object.values(record).flatMap(podBase64);
};

const podUrl = (value: unknown): string | undefined => {
  if (typeof value === "string") return /^https?:\/\//i.test(value) ? value : undefined;
  if (Array.isArray(value)) return value.map(podUrl).find(Boolean);
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  for (const key of ["download_url", "downloadUrl", "file_url", "fileUrl", "url", "link"]) {
    const found = podUrl(record[key]);
    if (found) return found;
  }
  return Object.values(record).map(podUrl).find(Boolean);
};

const savePod = (name: string, value: string, contentType: string) => {
  const normalized = value.replace(/^data:[^;]+;base64,/, "");
  const bytes = Uint8Array.from(atob(normalized), (character) => character.charCodeAt(0));
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([bytes], { type: contentType }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 500);
};

const saveMergedPdf = async (name: string, values: string[]) => {
  const bytes = await mergeProviderPdfs(values);
  const url = URL.createObjectURL(new Blob([bytes.buffer as ArrayBuffer], { type: "application/pdf" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
};

function mapShipment(row: Record<string, unknown>): Shipment {
  const status = normalizeStatus(row.status);
  const id = String(row.id ?? "unknown");
  const identity = clientShipmentIdentity(row);
  const lrNumber = String(row.lr_number ?? "").trim() || undefined;
  const masterAwb = String(row.master_awb ?? row.provider_awb ?? "").trim() || undefined;
  const trackingNumber = String(row.tracking_number ?? "").trim() || undefined;
  const providerReference = String(row.provider_reference ?? "").trim() || undefined;
  const pickupReference = String(row.pickup_reference ?? "").trim() || undefined;
  const invoiceNumber = identity.invoice || undefined;
  const consignor = addressName(row.origin_address_json) || String(row.consignor ?? "").trim() || "Not provided";
  const consignee = addressName(row.destination_address_json) || String(row.consignee ?? "").trim() || "Not provided";
  const legacyReference = trackingNumber || providerReference;
  const isTrackon = String(row.provider ?? "").toLowerCase() === "trackon";
  const reference = (isTrackon ? legacyReference : lrNumber || masterAwb || pickupReference || legacyReference) || identity.display || "Not recorded";
  const pssReference = identity.pss;
  const referenceLabel = isTrackon ? legacyReference ? "AWB" : identity.displayLabel : lrNumber ? "LRN" : masterAwb ? "Master AWB" : pickupReference ? "PUR" : legacyReference ? "Provider reference" : identity.displayLabel;
  const createdAt = String(row.created_at ?? "");
  const rawEvents = Array.isArray(row.tracking_events) ? row.tracking_events as Array<Record<string, unknown>> : [];
  const providerEvents = rawEvents.filter((event) => (isTrackon ? /^provider:trackon$/i : /^(provider|webhook):delhivery$/i).test(String(event.source ?? event.created_by_user_id ?? "").trim()));
  const events = (providerEvents.length ? providerEvents : rawEvents).map((event) => ({
    title: customerEventTitle(event.status, event.description),
    description: customerEventDescription(event.status, event.description),
    location: String(event.location ?? "Not provided"),
    eventTime: String(event.event_time ?? event.created_at ?? createdAt),
    status: normalizeStatus(event.status),
    source: String(event.source ?? event.created_by_user_id ?? "").trim() || undefined,
  })).sort((left, right) => left.eventTime.localeCompare(right.eventTime));
  const providerSyncStatus = String(row.provider_sync_status ?? "").trim() || undefined;
  const fallbackEventDescription = status === "Exception" || providerSyncStatus?.toLowerCase() === "failed"
    ? "Shipment needs attention. Courier confirmation is not available."
    : status === "Booked" && !(isTrackon ? legacyReference : lrNumber || masterAwb)
      ? "Booking request recorded; awaiting courier confirmation."
      : "No courier tracking events are available yet.";
  return {
    id,
    pssReference,
    orderReference: identity.order,
    lookup: identity.lookup,
    reference,
    referenceLabel,
    lrNumber,
    masterAwb,
    trackingNumber,
    providerReference,
    pickupReference,
    boxAwbs: parseBoxAwbs(row.box_awbs_json),
    provider: String(row.provider ?? "Delhivery"),
    status,
    pieces: Number(row.pieces ?? 1),
    weight: recordedWeightLabel(row.total_weight_kg),
    overrideWeight: positiveRecordedKg(row.weight_override_kg) !== null ? recordedWeightLabel(row.weight_override_kg) : undefined,
    origin: String(row.origin ?? "Not provided"),
    pickupAddress: addressText(row.origin_address_json, row.origin),
    destination: String(row.destination ?? "Not provided"),
    deliveryAddress: addressText(row.destination_address_json, row.destination),
    consignor,
    consignee,
    createdAt,
    updatedAt: String(row.updated_at ?? createdAt),
    edd: String(row.edd ?? "Awaiting provider estimate"),
    dimensions: formatDimensions(row.dimensions_json ?? row.dimensions),
    productDescription: String(row.description ?? row.product_description ?? "Not provided"),
    paymentMode: shipmentPaymentLabel(row.payment_mode),
    serviceType: shipmentServiceLabel(row.product_type ?? row.shipment_type ?? row.service_type),
    invoiceValue: String(row.declared_value ?? "Not provided"),
    ewayBills: String(row.eway_bills ?? "0"),
    events: events.length ? events : [{ title: status, description: fallbackEventDescription, location: String(row.origin ?? "Not provided"), eventTime: createdAt, status }],
    providerSyncStatus,
    providerBookingId: String(row.provider_booking_id ?? "").trim() || undefined,
    providerPickupId: String(row.provider_pickup_id ?? "").trim() || undefined,
    invoiceNumber,
  };
}

const statusLabel = (shipment: Shipment) => {
  if (shipment.providerSyncStatus?.toLowerCase() === "failed" && shipment.status === "Exception") return "Provider booking failed";
  const hasCourierReference = shipment.provider.toLowerCase() === "trackon" ? Boolean(shipment.trackingNumber || shipment.providerReference) : Boolean(shipment.lrNumber || shipment.masterAwb || shipment.trackingNumber || shipment.providerReference);
  if (shipment.status === "Booked" && !hasCourierReference) return "Awaiting courier confirmation";
  if (shipment.status === "Booked" && shipment.events.some((event) => event.title === "Manifested" || /manifested|manifest/i.test(event.description))) return "Manifested";
  if (shipment.status === "Booked") return "Ready to Ship";
  return shipment.status;
};

const statusTone = (status: Status) => status === "Exception" ? "danger" : status === "Delivered" ? "success" : status === "Delayed" ? "warning" : "info";

function StatusChip({ children, tone = "neutral" }: { children: React.ReactNode; tone?: "neutral" | "purple" | "blue" | "green" | "amber" }) {
  return <span className={cn("inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-medium", tone === "purple" && "border-purple-200 bg-purple-50 text-purple-700", tone === "blue" && "border-blue-200 bg-blue-50 text-blue-700", tone === "green" && "border-emerald-200 bg-emerald-50 text-emerald-700", tone === "amber" && "border-amber-200 bg-amber-50 text-amber-700", tone === "neutral" && "border-slate-200 bg-white text-slate-600")}>{children}</span>;
}

function SectionHeader({ icon, title, open, onClick }: { icon: React.ReactNode; title: string; open: boolean; onClick: () => void }) {
  return <button type="button" onClick={onClick} aria-expanded={open} className="flex w-full items-center justify-between gap-3 px-4 py-4 text-left transition hover:bg-slate-50 sm:px-5"><span className="flex items-center gap-2 text-sm font-semibold text-slate-900">{icon}{title}</span>{open ? <ChevronUp className="size-4 text-slate-500" /> : <ChevronDown className="size-4 text-slate-500" />}</button>;
}

function ShipmentActions({ onNotice, onInvoice, onPod, onLr, labelMenu, carrierDocumentsAvailable = true }: { onNotice: (message: string) => void; onInvoice: () => void; onPod: () => void; onLr: () => void; labelMenu: React.ReactNode; carrierDocumentsAvailable?: boolean }) {
  const actionClass = "inline-flex h-10 items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50";
  return <div className="grid grid-cols-6 gap-2 sm:grid-cols-5"><button type="button" onClick={() => onNotice("Raise ticket is available through the PSS support workflow.")} className={cn(actionClass, "col-span-2 sm:col-span-1")}><LifeBuoy className="size-3.5" />Raise ticket</button>{carrierDocumentsAvailable && <><button type="button" onClick={onLr} className={cn(actionClass, "col-span-2 sm:col-span-1")}><Download className="size-3.5" />Download WayBill</button><button type="button" onClick={onPod} className={cn(actionClass, "col-span-2 sm:col-span-1")}><FileCheck2 className="size-3.5" />POD</button></>}<button type="button" onClick={onInvoice} className={cn(actionClass, "col-span-2 col-start-2 sm:col-start-auto sm:col-span-1")}><ReceiptText className="size-3.5" />Invoice</button>{carrierDocumentsAvailable ? <div className="col-span-2 col-start-4 sm:col-start-auto sm:col-span-1">{labelMenu}</div> : <p className="col-span-full text-xs text-slate-500">Trackon carrier documents are not enabled in the panel. Use its portal or contact support.</p>}</div>;
}

function TrackingTimeline({ shipment, scanOpen, setScanOpen }: { shipment: Shipment; scanOpen: boolean; setScanOpen: (value: boolean) => void }) {
  const stages: Status[] = shipment.status === "Exception" ? ["Booked", "Exception", "Out for delivery", "Delivered"] : ["Booked", "In transit", "Out for delivery", "Delivered"];
  const current = shipment.status === "Exception" ? 1 : shipment.status === "Delayed" ? 1 : Math.max(0, stages.indexOf(shipment.status));
  const latest = shipment.events.at(-1);
  const firstStageLabel = shipment.events.some((event) => event.title === "Manifested" || /manifested|manifest/i.test(event.description)) ? "Manifested" : "Booked";
  const history = [...shipment.events].reverse();
  return <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"><div className="flex items-center gap-2 border-b border-slate-200 px-4 py-4 sm:px-5"><div className="grid size-7 place-items-center rounded-md bg-rose-50 text-rose-600"><Truck className="size-4" /></div><h2 className="text-base font-semibold text-slate-900">Shipment tracking</h2></div><div className="px-4 py-5 sm:px-6"><ol aria-label="Shipment tracking" className="space-y-0">{stages.map((stage, index) => { const complete = index <= current; const active = index === current; const event = index === current ? latest : undefined; return <li key={stage} className="relative flex gap-3"><div className="flex w-4 shrink-0 flex-col items-center"><span className={cn("z-10 mt-0.5 grid size-4 place-items-center rounded-full border-2 bg-white", complete ? "border-emerald-500" : "border-slate-300")}>{complete && <span className="size-2 rounded-full bg-emerald-500" />}</span>{index < stages.length - 1 && <span className={cn("w-0.5 flex-1", index < current ? "bg-emerald-500" : "bg-slate-200")} />}</div><div className={cn("min-w-0 flex-1", index < stages.length - 1 ? "pb-7" : "pb-1")}><div className={cn("text-sm font-semibold", active ? "text-slate-900" : "text-slate-400")}>{stage === "Booked" ? firstStageLabel : stage}</div>{active && event?.eventTime && <p className="mt-0.5 text-xs text-slate-500">{formatDateTime(event.eventTime)}</p>}{active && event && event.location !== "Not provided" && <p className="mt-1 flex items-center gap-1.5 text-xs font-medium text-slate-700"><MapPin className="size-3.5 text-blue-600" />Current location: {event.location}</p>}{active && index === current && history.length > 1 && <div className="mt-3"><button type="button" onClick={() => setScanOpen(!scanOpen)} className="inline-flex items-center gap-1.5 px-1 py-2 text-xs font-medium text-blue-600 hover:text-blue-700">{scanOpen ? "Hide movement history" : "View movement history"}<ChevronDown className={cn("size-3.5 transition", scanOpen && "rotate-180")} /></button></div>}{active && scanOpen && history.length > 1 && <div className="mt-3 space-y-3 border-l-2 border-blue-100 pl-3 text-xs">{history.map((item, itemIndex) => <div key={`${item.eventTime}-${itemIndex}`} className="relative"><span className="block text-slate-500">{formatDateTime(item.eventTime)}</span><span className="mt-0.5 block font-medium text-slate-700">{item.description}</span>{item.location !== "Not provided" && <span className="mt-0.5 flex items-center gap-1 text-slate-500"><MapPin className="size-3" />{item.location}</span>}</div>)}</div>}</div></li>; })}</ol></div></section>;
}

function DetailRow({ label, value, action }: { label: string; value: string; action?: React.ReactNode }) {
  return <div className="flex items-start justify-between gap-4 border-b border-slate-100 py-2.5 last:border-0"><span className="text-xs text-slate-500">{label}</span><span className="flex min-w-0 items-center gap-1 text-right text-xs font-medium text-slate-800">{value}{action}</span></div>;
}

function Identifier({ label, value }: { label: string; value?: string }) {
  return <div className="min-w-0 rounded-md border border-slate-200 bg-slate-50 px-3 py-2"><p className="text-[10px] font-medium uppercase tracking-wide text-slate-500">{label}</p><p className="mt-1 break-words [overflow-wrap:anywhere] text-xs font-semibold text-slate-800" title={value || "Not available"}>{value || "Not available"}</p></div>;
}

function DelhiveryTrackingSkeleton() {
  const identifiers = Array.from({ length: 8 });
  const stages = Array.from({ length: 4 });
  return <div className="tracking-pane min-h-full w-full min-w-0 bg-background text-foreground" role="status" aria-label="Loading tracking" aria-busy="true">
    <main className="mx-auto w-full max-w-[1400px] space-y-4 p-4 sm:p-6">
      <section className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm"><SkeletonProvider className="h-10 w-full rounded-lg" /></section>
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"><div className="px-4 pb-4 pt-5 sm:px-6">
        <div className="flex items-start justify-between gap-3"><div className="flex min-w-0 items-start gap-3"><SkeletonProvider className="size-11 shrink-0 rounded-md" /><div className="min-w-0 space-y-2"><SkeletonProvider className="h-6 w-64 max-w-[70vw] rounded-md" /><SkeletonProvider className="h-4 w-56 max-w-[60vw] rounded-md" /><SkeletonProvider className="h-4 w-40 rounded-md" /></div></div><SkeletonProvider className="h-9 w-20 shrink-0 rounded-md" /></div>
        <div className="mt-4 border-t border-slate-200 pt-4"><div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">{identifiers.map((_, index) => <div key={index} className="rounded-lg bg-slate-50 p-3"><SkeletonProvider className="h-3 w-24 rounded" /><SkeletonProvider className="mt-2 h-4 w-full max-w-36 rounded" /></div>)}</div><div className="mt-3 flex flex-wrap gap-2">{Array.from({ length: 4 }).map((_, index) => <SkeletonProvider key={index} className="h-6 w-20 rounded-full" />)}</div><SkeletonProvider className="mt-4 h-14 w-full rounded-md" /></div>
      </div></section>
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"><div className="flex items-center gap-2 border-b border-slate-200 px-4 py-4 sm:px-5"><SkeletonProvider className="size-7 rounded-md" /><SkeletonProvider className="h-5 w-40 rounded" /></div><div className="px-4 py-5 sm:px-6"><div className="space-y-0">{stages.map((_, index) => <div key={index} className="relative flex gap-3"><div className="flex w-4 shrink-0 flex-col items-center"><SkeletonProvider className="z-10 mt-0.5 size-4 rounded-full" />{index < stages.length - 1 && <SkeletonProvider className="w-0.5 flex-1 min-h-14 rounded-none" />}</div><div className="min-w-0 flex-1 pb-7"><SkeletonProvider className="h-4 w-28 rounded" />{index === 0 && <SkeletonProvider className="mt-2 h-3 w-32 rounded" />}</div></div>)}</div></div></section>
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"><div className="flex items-center gap-2 border-b border-slate-200 px-4 py-4 sm:px-5"><SkeletonProvider className="size-7 rounded-md" /><SkeletonProvider className="h-5 w-32 rounded" /><SkeletonProvider className="ml-auto size-4 rounded" /></div><div className="px-4 pb-4 sm:px-5"><SkeletonProvider className="mt-4 h-24 w-full rounded-lg" /><div className="mt-4 space-y-3"><SkeletonProvider className="h-8 w-full rounded" /><SkeletonProvider className="h-8 w-full rounded" /></div><SkeletonProvider className="mt-4 h-36 w-full rounded-lg" /></div></section>
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"><div className="flex items-center gap-2 border-b border-slate-200 px-4 py-4 sm:px-5"><SkeletonProvider className="size-7 rounded-md" /><SkeletonProvider className="h-5 w-24 rounded" /><SkeletonProvider className="ml-auto size-4 rounded" /></div><div className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5"><SkeletonProvider className="h-20 w-full rounded-lg" /><SkeletonProvider className="h-20 w-full rounded-lg" /></div></section>
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"><div className="flex items-center gap-2"><SkeletonProvider className="size-7 rounded-md" /><SkeletonProvider className="h-5 w-32 rounded" /></div><div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">{Array.from({ length: 5 }).map((_, index) => <SkeletonProvider key={index} className="h-9 rounded-md" />)}</div></section>
    </main>
  </div>;
}

function TrackingSearch({ query, setQuery, searching, results, onSelect, error }: {
  query: string;
  setQuery: (value: string) => void;
  searching: boolean;
  error?: string;
  results: Shipment[];
  onSelect: (shipment: Shipment) => void;
}) {
  const visibleResults = query.trim() ? results : [];
  return <section className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm"><label className="relative block"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" /><input aria-label="Search shipments in tracking" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search shipments, LR / LRN, AWB, PUR, or PSS reference…" className="h-10 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-9 text-sm outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10" />{query && <button type="button" aria-label="Clear shipment search" onClick={() => setQuery("")} className="absolute right-2 top-1/2 rounded p-1 text-slate-500 hover:bg-slate-100"><X className="size-4" /></button>}</label>{query.trim() && <div className="mt-2 max-h-64 overflow-y-auto rounded-lg border border-slate-200">{searching ? <p className="p-3 text-xs text-slate-500">Searching shipments…</p> : error ? <p role="alert" className="p-3 text-xs text-destructive">{error}</p> : visibleResults.length ? visibleResults.map((shipment) => <button type="button" key={shipment.id} onClick={() => onSelect(shipment)} className="flex w-full items-start justify-between gap-3 border-b border-slate-100 px-3 py-2.5 text-left last:border-0 hover:bg-slate-50"><span className="min-w-0"><span className="block truncate text-xs font-semibold text-slate-900">{shipment.referenceLabel} {shipment.reference}</span><span className="mt-0.5 block truncate text-[11px] text-slate-500">{shipment.origin} → {shipment.destination}</span></span><StatusChip tone="blue">{shipment.status}</StatusChip></button>) : <p className="p-3 text-xs text-slate-500">No shipment matched that PSS reference, LR/LRN, AWB, or PUR.</p>}</div>}</section>;
}

export default function DelhiveryTrackingPane({ initialShipmentId = "" }: { initialShipmentId?: string }) {
  const router = useRouter();
  const [shipments, setShipments] = useState<Shipment[]>([]);
  const selectedId = initialShipmentId;
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const [scanOpen, setScanOpen] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(true);
  const [addressesOpen, setAddressesOpen] = useState(true);
  const [fullAddress, setFullAddress] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [query, setQuery] = useState("");
  const [searchResults, setSearchResults] = useState<Shipment[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const searchRequestId = useRef(0);
  const [routeShipmentLoaded, setRouteShipmentLoaded] = useState(false);
  const [invoiceDocuments, setInvoiceDocuments] = useState<ShipmentDocument[]>([]);
  const [invoiceDocumentsLoading, setInvoiceDocumentsLoading] = useState(false);
  const routeRefreshId = useRef<string | null>(null);

  const load = async (showNotice = false) => {
    setLoadError("");
    if (!selectedId) {
      setShipments([]);
      setRouteShipmentLoaded(true);
      setLoading(false);
      if (showNotice) setNotice("Search for a shipment to open its tracking details.");
      return;
    }
    setLoading(true);
    try {
      const result = await pssApi<{ data?: Record<string, unknown> }>(`/v1/shipments/${encodeURIComponent(selectedId)}`);
      if (!result.data?.id) throw new Error("The requested shipment was not found.");
      setShipments([mapShipment(result.data)]);
      setRouteShipmentLoaded(true);
      if (showNotice) setNotice("Shipment details refreshed.");
    } catch (error) {
      const message = getPssErrorDetails(error, "Shipment data is temporarily unavailable.").message;
      setLoadError(message); setNotice(message); setRouteShipmentLoaded(true);
    } finally { setLoading(false); }
  };

  // Load only the shipment explicitly linked in the URL. An unselected tracking
  // page stays empty and never fetches the entire Client shipment register.
  // This effect intentionally uses the ID captured by the first route render.
  // eslint-disable-next-line react-hooks/set-state-in-effect, react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, []);

  /* eslint-disable react-hooks/set-state-in-effect -- debounced search state must reset synchronously when the query is cleared. */
  useEffect(() => {
    const term = query.trim();
    const requestId = ++searchRequestId.current;
    setSearchResults([]);
    setSearchError("");
    if (!term) { setSearching(false); return; }
    setSearching(true);
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void pssApi<{ data?: Record<string, unknown>[] }>(`/v1/shipments?view=client_register&limit=50&offset=0&search=${encodeURIComponent(term.slice(0, 120))}`, { signal: controller.signal, cache: "no-store" })
        .then((result) => { if (requestId === searchRequestId.current) setSearchResults((result.data ?? []).map(mapShipment)); })
        .catch((error) => { if (requestId === searchRequestId.current) { setSearchResults([]); setSearchError(getPssErrorDetails(error, "Shipment search is temporarily unavailable.").message); } })
        .finally(() => { if (requestId === searchRequestId.current) setSearching(false); });
    }, 250);
    return () => { controller.abort(); window.clearTimeout(timer); if (requestId === searchRequestId.current) searchRequestId.current += 1; };
  }, [query]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const selected = useMemo(() => {
    const candidates = selectedId ? shipments.filter((shipment) => shipment.lookup.includes(selectedId) || shipment.reference === selectedId) : [];
    const linked = selectedId ? shipments.find((shipment) => shipment.id === selectedId) || (candidates.length === 1 ? candidates[0] : undefined) : undefined;
    return linked;
  }, [shipments, selectedId]);
  const selectSearchResult = (shipment: Shipment) => {
    router.replace(`/dashboard/shipmentTracking?id=${encodeURIComponent(shipment.id)}`);
    setQuery("");
  };

  const refreshTracking = useCallback(async (shipment: Shipment = selected as Shipment) => {
    if (!shipment) return;
    const trackon = shipment.provider.toLowerCase() === "trackon";
    const hasReference = trackon ? Boolean(shipment.trackingNumber || shipment.providerReference) : Boolean(shipment.lrNumber || shipment.masterAwb || shipment.trackingNumber || shipment.providerReference);
    if (!hasReference) {
      setNotice(trackon ? "Live tracking is unavailable until a Trackon AWB is recorded." : "Live tracking is unavailable until Delhivery publishes an LR/AWB.");
      return;
    }
    setRefreshing(true); setNotice("");
    try {
      const result = await pssApi<{ data?: Array<Record<string, unknown>>; provider_status?: string }>(`/v1/shipments/${encodeURIComponent(shipment.id)}/tracking`);
      const events = (result.data ?? []).map((event) => ({ title: customerEventTitle(event.status, event.description), description: customerEventDescription(event.status, event.description), location: String(event.location ?? "Not provided"), eventTime: String(event.event_time ?? shipment.updatedAt), status: normalizeStatus(event.status) })).sort((left, right) => left.eventTime.localeCompare(right.eventTime));
      let refreshedShipment: Shipment | undefined;
      try {
        const detail = await pssApi<{ data?: Record<string, unknown> }>(`/v1/shipments/${encodeURIComponent(shipment.id)}`);
        if (detail.data && String(detail.data.id) === shipment.id) refreshedShipment = mapShipment(detail.data);
      } catch {
        // Tracking status can still be displayed if the follow-up record read fails.
      }
      setShipments((current) => current.map((currentShipment) => {
        if (currentShipment.id !== shipment.id) return currentShipment;
        const latestEvent = events.at(-1);
        return {
          ...(refreshedShipment ? { ...currentShipment, ...refreshedShipment } : currentShipment),
          events: events.length ? events : currentShipment.events,
          status: trackon ? refreshedShipment?.status ?? currentShipment.status : latestEvent?.status ?? refreshedShipment?.status ?? currentShipment.status,
          updatedAt: trackon ? refreshedShipment?.updatedAt ?? currentShipment.updatedAt : latestEvent?.eventTime ?? refreshedShipment?.updatedAt ?? currentShipment.updatedAt,
        };
      }));
      const providerStatus = String(result.provider_status ?? "").toLowerCase();
      const providerFailed = providerStatus !== "accepted";
      setNotice(providerFailed ? "Showing stored tracking. Live courier refresh was not confirmed." : "Live tracking loaded.");
    } catch (error) { setNotice(getPssErrorDetails(error, "Live tracking could not be loaded.").message); } finally { setRefreshing(false); }
  }, [selected]);

  useEffect(() => {
    if (!routeShipmentLoaded || !selected || routeRefreshId.current === selected.id) return;
    routeRefreshId.current = selected.id;
    void refreshTracking(selected);
  }, [routeShipmentLoaded, selected, refreshTracking]);

  const selectedShipmentId = selected?.id;
  useEffect(() => {
    if (!selectedShipmentId) return;
    let cancelled = false;
    const shipmentId = selectedShipmentId;
    void (async () => {
      await Promise.resolve();
      if (cancelled) return;
      setInvoiceDocuments([]);
      setInvoiceDocumentsLoading(true);
      try {
        const result = await pssApi<{ data?: Array<Record<string, unknown>> }>(`/v1/shipments/${encodeURIComponent(shipmentId)}/documents`, { cache: "no-store" });
        if (cancelled) return;
        const documents = (result.data ?? []).filter((document) => {
          const filename = String(document.original_filename ?? "").toLowerCase();
          return !isProviderArtifactFilename(filename);
        }).map((document) => ({
          id: String(document.id ?? ""),
          original_filename: String(document.original_filename || "Invoice document"),
          content_type: String(document.content_type ?? "") || undefined,
          file_size_bytes: Number(document.file_size_bytes ?? 0) || undefined,
        })).filter((document) => document.id);
        setInvoiceDocuments(documents);
      } catch (error) {
        if (!cancelled) setNotice(`Invoice documents could not be loaded: ${getPssErrorDetails(error, "Document list unavailable.").message}`);
      } finally {
        if (!cancelled) setInvoiceDocumentsLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [selectedShipmentId]);

  if (loading && !shipments.length) return <DelhiveryTrackingSkeleton />;
  if (!selected) return <div className="tracking-pane min-h-full w-full min-w-0 bg-background p-4 text-foreground sm:p-6"><main className="mx-auto w-full max-w-[1400px] space-y-4"><TrackingSearch query={query} setQuery={setQuery} searching={searching} error={searchError} results={searchResults} onSelect={selectSearchResult} /><div className="grid min-h-[320px] place-items-center rounded-xl border border-border bg-card p-8 text-center"><div><Package className="mx-auto size-7 text-muted-foreground" /><h1 className="mt-3 text-base font-semibold">{loadError ? "Shipment data is unavailable" : selectedId ? "Shipment not found" : "No shipment selected"}</h1><p className="mt-1 text-sm text-muted-foreground">{loadError || (selectedId ? `The linked shipment ${selectedId} could not be loaded.` : "Search by PSS reference, LR/LRN, AWB, or pickup reference to open a shipment here.")}</p>{loadError && <button type="button" onClick={() => void load(true)} className="mt-4 rounded-md border border-input px-3 py-2 text-xs font-semibold">Retry</button>}</div></div></main></div>;

  const tone = statusTone(selected.status);
  const latest = selected.events.at(-1);
  const copyReference = async () => { try { await navigator.clipboard.writeText(selected.reference); } catch { /* clipboard may be unavailable */ } setCopied(true); window.setTimeout(() => setCopied(false), 1400); };
  const hasProviderReference = Boolean(selected.lrNumber || selected.masterAwb || selected.trackingNumber || selected.providerReference);
  const isReadyToShip = selected.status === "Booked" && hasProviderReference && !selected.events.some((event) => event.title === "Manifested" || /manifested|manifest/i.test(event.description));
  const visibleStatus = statusLabel(selected);
  const fullDeliveryAddress = selected.deliveryAddress;

  const showInvoice = () => {
    setSummaryOpen(true);
    setNotice(invoiceDocuments.length
      ? `${invoiceDocuments.length} uploaded invoice document${invoiceDocuments.length === 1 ? "" : "s"} available in Order summary.`
      : invoiceDocumentsLoading ? "Loading uploaded invoice documents…" : "No uploaded invoice documents are attached to this shipment.");
  };

  const downloadInvoiceDocument = async (invoice: ShipmentDocument) => {
    setNotice(`Downloading ${invoice.original_filename}…`);
    try {
      const { blob } = await pssApiFile(`/v1/documents/${encodeURIComponent(invoice.id)}`);
      if (!blob.size) throw new Error("The stored invoice document is empty.");
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = invoice.original_filename;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice("Uploaded invoice downloaded.");
    } catch (error) {
      setNotice(`Invoice download failed: ${getPssErrorDetails(error, "The invoice could not be downloaded.").message}`);
    }
  };

  const downloadPod = async () => {
    setNotice("Requesting POD from Delhivery…");
    try {
      const result = await pssApi<{ data?: { artifact?: unknown } }>(`/v1/shipments/${encodeURIComponent(selected.id)}/document?doc_type=LM_POD`);
      const artifact = result.data?.artifact;
      const base64 = podBase64(artifact).map((value) => value.replace(/^data:[^;]+;base64,/, "")).find((value) => value.length > 100);
      const directUrl = podUrl(artifact);
      const pdfCopies = podBase64(artifact).map((value) => value.replace(/^data:[^;]+;base64,/, "")).filter((value) => value.length > 100);
      if (pdfCopies.length > 1) {
        await saveMergedPdf(`lr-${selected.reference}.pdf`, pdfCopies);
        setNotice(`LR downloaded from Delhivery (${pdfCopies.length} copies).`);
        return;
      }
      if (base64) {
        const type = typeof (artifact as Record<string, unknown> | undefined)?.content_type === "string" ? String((artifact as Record<string, unknown>).content_type) : "image/jpeg";
        savePod(`delhivery-pod-${selected.reference}.${type.includes("pdf") ? "pdf" : "jpg"}`, base64, type);
        setNotice("POD downloaded from Delhivery.");
        return;
      }
      if (directUrl) {
        window.open(directUrl, "_blank", "noopener,noreferrer");
        setNotice("POD opened from Delhivery.");
        return;
      }
      setNotice("POD is pending Delhivery publication; please retry shortly.");
    } catch (error) {
      setNotice(`POD download failed: ${getPssErrorDetails(error, "The POD could not be retrieved from Delhivery.").message}`);
    }
  };

  const downloadLr = async () => {
    setNotice("Requesting LR from Delhivery…");
    try {
      const result = await pssApi<{ data?: { artifact?: unknown } }>(`/v1/shipments/${encodeURIComponent(selected.id)}/lr-copy`);
      const artifact = result.data?.artifact;
      const base64 = podBase64(artifact).map((value) => value.replace(/^data:[^;]+;base64,/, "")).find((value) => value.length > 100);
      const directUrl = podUrl(artifact);
      if (base64) {
        const type = typeof (artifact as Record<string, unknown> | undefined)?.content_type === "string" ? String((artifact as Record<string, unknown>).content_type) : "application/pdf";
        savePod(`lr-${selected.reference}.pdf`, base64, type);
        setNotice("LR downloaded from Delhivery.");
        return;
      }
      if (directUrl) {
        const link = document.createElement("a"); link.href = directUrl; link.download = `lr-${selected.reference}.pdf`; link.target = "_blank"; link.rel = "noopener noreferrer"; link.click();
        setNotice("LR download started.");
        return;
      }
      setNotice("LR is pending Delhivery publication; please retry shortly.");
    } catch (error) {
      setNotice(`LR download failed: ${getPssErrorDetails(error, "The LR could not be retrieved from Delhivery.").message}`);
    }
  };

  return <div className="tracking-pane relative min-h-full w-full min-w-0 bg-background text-foreground">
    <main className="mx-auto w-full max-w-[1400px] space-y-4 p-4 sm:p-6">
      <TrackingSearch query={query} setQuery={setQuery} searching={searching} error={searchError} results={searchResults} onSelect={selectSearchResult} />
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"><div className="px-4 pb-4 pt-5 sm:px-6"><div className="flex items-start justify-between gap-3"><div className="flex min-w-0 items-start gap-3"><div className="grid size-11 shrink-0 place-items-center rounded-md bg-rose-50 text-rose-600"><Truck className="size-5" /></div><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h1 className="text-xl font-semibold tracking-tight">{selected.referenceLabel} {selected.reference}</h1><button type="button" aria-label="Copy shipment reference" onClick={() => void copyReference()} className="rounded p-1 text-slate-500 hover:bg-slate-100"><Copy className="size-3.5" /></button></div><p className="mt-1 text-sm text-slate-600">{selected.masterAwb ? `Master AWB: ${selected.masterAwb} · ` : ""}{selected.pieces} {selected.pieces === 1 ? "Box" : "Boxes"}</p><p className="mt-1 text-sm text-slate-600">· Created on: {formatDate(selected.createdAt)}</p></div></div><button type="button" onClick={() => void refreshTracking()} disabled={refreshing} className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"><RefreshCw className={cn("size-3.5", refreshing && "animate-spin")} />Refresh</button></div><div className="mt-4 border-t border-slate-200 pt-4"><div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4"><Identifier label="PSS reference" value={selected.pssReference || undefined} /><Identifier label="Order reference" value={selected.orderReference || undefined} /><Identifier label="Internal shipment ID" value={selected.id} /><Identifier label="LR / LRN" value={selected.lrNumber} /><Identifier label="AWB / waybill" value={selected.masterAwb || selected.trackingNumber || selected.providerReference} /><Identifier label="Box AWB(s)" value={selected.boxAwbs.length ? selected.boxAwbs.join(", ") : undefined} /><Identifier label="Submitted invoice reference" value={selected.invoiceNumber} /><Identifier label="Pickup reference" value={selected.pickupReference} /><Identifier label="Courier confirmation" value={selected.providerSyncStatus === "failed" ? "Courier update needs attention" : selected.providerSyncStatus ? "Courier update received" : "Awaiting courier confirmation"} /></div><div className="mt-3 flex flex-wrap gap-2"><StatusChip tone={tone === "danger" ? "purple" : "neutral"}>{visibleStatus}</StatusChip><StatusChip tone="blue">{selected.provider}</StatusChip><StatusChip tone="blue">{selected.serviceType}</StatusChip><StatusChip tone="blue">{selected.paymentMode}</StatusChip></div><div className={cn("mt-4 flex items-start gap-3 rounded-md px-3 py-3", tone === "danger" ? "bg-rose-50" : "bg-emerald-50/70")}><Truck className={cn("mt-0.5 size-4 shrink-0", tone === "danger" ? "text-rose-600" : "text-emerald-600")} /><div><p className="text-sm font-medium">{visibleStatus}</p><p className="mt-0.5 text-xs text-slate-600">{selected.status === "Booked" && !(selected.lrNumber || selected.masterAwb || selected.trackingNumber || selected.providerReference) ? "No LR/AWB has been received; courier booking is not confirmed in this panel." : isReadyToShip ? "Print shipping label and schedule pickup to get it delivered without any delays" : latest?.description ?? "Shipment movement is being tracked from the provider."}</p></div></div></div></div></section>
      <TrackingTimeline shipment={selected} scanOpen={scanOpen} setScanOpen={setScanOpen} />
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"><SectionHeader icon={<ReceiptText className="size-4 text-rose-600" />} title="Order summary" open={summaryOpen} onClick={() => setSummaryOpen(!summaryOpen)} />{summaryOpen && <div className="border-t border-slate-200 px-4 pb-4 sm:px-5"><div className="mt-4 rounded-lg bg-slate-50 p-3"><h3 className="mb-3 text-sm font-semibold">Box details</h3><div className="grid grid-cols-2 gap-4"><div><p className="text-xs text-slate-500">Box count</p><p className="mt-1 text-xs font-semibold">{selected.pieces}</p></div><div><p className="text-xs text-slate-500">Dimensions</p><p className="mt-1 text-xs font-semibold">{selected.dimensions}</p></div></div></div><div className="mt-4 space-y-1"><DetailRow label="Declared weight" value={selected.weight} />{selected.overrideWeight && <DetailRow label="Recorded adjustment" value={selected.overrideWeight} />}</div><div className="mt-4 rounded-lg bg-slate-50 p-3"><h3 className="mb-3 text-sm font-semibold">Invoice details</h3><DetailRow label="Payment mode" value={selected.paymentMode === "Not provided" ? "Prepaid" : selected.paymentMode} /><DetailRow label="Product description" value={selected.productDescription} /><DetailRow label="PO number" value="NIL" action={<button type="button" onClick={() => setNotice("PO editing is available from the shipment workflow.")} className="ml-1 text-blue-600">Add</button>} /><DetailRow label="PO expiry date" value="NIL" action={<button type="button" onClick={() => setNotice("PO expiry editing is available from the shipment workflow.")} className="ml-1 text-blue-600">Add</button>} /><DetailRow label="Invoices" value={invoiceDocumentsLoading ? "Loading…" : String(invoiceDocuments.length)} /><DetailRow label="Total invoice value" value={selected.invoiceValue} /><DetailRow label="E-way bills" value={selected.ewayBills} />{!invoiceDocumentsLoading && <div className="mt-3 border-t border-slate-200 pt-3"><p className="mb-2 text-xs font-medium text-slate-500">Uploaded invoice documents</p>{invoiceDocuments.length ? <ul className="space-y-2">{invoiceDocuments.map((invoice) => <li key={invoice.id} className="flex flex-wrap items-center justify-between gap-2"><span className="min-w-0 break-all text-xs text-slate-700">{invoice.original_filename}</span><button type="button" onClick={() => void downloadInvoiceDocument(invoice)} className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"><Download className="size-3" />Download</button></li>)}</ul> : <p className="text-xs text-slate-500">No uploaded invoice documents are attached to this shipment.</p>}</div>}</div></div>}</section>
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"><SectionHeader icon={<MapPin className="size-4 text-rose-600" />} title="Addresses" open={addressesOpen} onClick={() => setAddressesOpen(!addressesOpen)} />{addressesOpen && <div className="border-t border-slate-200 px-4 pb-4 sm:px-5"><div className="mt-4 grid gap-4 sm:grid-cols-2"><div><p className="text-xs text-slate-500">Pickup Address</p><p className="mt-1 text-sm font-semibold">{selected.consignor}</p><p className="text-xs text-slate-600">{selected.pickupAddress}</p></div><div><p className="text-xs text-slate-500">Delivery Address</p><p className="mt-1 text-sm font-semibold">{selected.consignee}</p><p className="text-xs text-slate-600">{fullAddress ? fullDeliveryAddress : fullDeliveryAddress.length > 44 ? `${fullDeliveryAddress.slice(0, 44)}…` : fullDeliveryAddress}</p>{fullDeliveryAddress.length > 44 && <button type="button" onClick={() => setFullAddress(!fullAddress)} className="mt-1 text-xs font-medium text-blue-600">{fullAddress ? "Show less" : "View Address"}</button>}</div></div></div>}</section>
      <section aria-label="Shipment actions" className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><div className="mb-3 flex items-center gap-2"><div className="grid size-7 place-items-center rounded-md bg-rose-50 text-rose-600"><ReceiptText className="size-4" /></div><div><h2 className="text-sm font-semibold text-slate-900">Shipment actions</h2><p className="text-xs text-slate-500">Documents and support for this shipment</p></div></div><ShipmentActions carrierDocumentsAvailable={selected.provider.toLowerCase() !== "trackon"} onNotice={setNotice} onInvoice={showInvoice} onPod={() => void downloadPod()} onLr={() => void downloadLr()} labelMenu={<DelhiveryLabelMenu shipmentId={selected.id} reference={selected.reference} boxes={selected.pieces} onNotice={setNotice} compact={false} />} /></section>
    </main>
    {notice && <div role="status" className="fixed bottom-20 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 shadow-lg"><CheckCircle2 className="size-3.5 text-emerald-600" />{notice}<button type="button" aria-label="Dismiss notice" onClick={() => setNotice("")}><X className="size-3.5" /></button></div>}
    {copied && <div role="status" className="fixed bottom-20 left-1/2 z-50 -translate-x-1/2 rounded-full bg-slate-950 px-4 py-2 text-xs font-medium text-white">Copied</div>}
  </div>;
}
