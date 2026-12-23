"use client";

import { clientShipmentIdentity } from "@/lib/shipment-identity";
import { recordedWeightLabel, shipmentWeightRecord } from "@/lib/recorded-shipment-weight";
import { ArrowDown, ArrowUp, Download, FileText, LifeBuoy, MoreVertical, PackageSearch, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { shipmentBookingAction } from "@/lib/shipment-booking-retry";
import type { ReactNode } from "react";
import { clientShipmentRegisterUrl, normalizeShipmentSearch } from "@/lib/client-shipment-register";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { getPssErrorDetails, pssApi, pssApiFile, subscribePssDataSync } from "@/lib/pss-api";
import { publicCourierName } from "@/lib/client-pricing-data";
import { clientAddressDetails } from "@/lib/address-display";
import { zipSync } from "fflate";
import { mergeProviderPdfs } from "@/lib/merge-pdf";
import { Skeleton, SkeletonInput, SkeletonTable, SkeletonText } from "@/components/ui/skeleton";
import { formatDate } from "@/lib/date-format";
import { DelhiveryLabelMenu } from "@/components/block/delhiveryLabelMenu";
import { countActiveShipmentStatuses, isDelayedShipment, toClientShipmentStatus } from "@/lib/shipment-status";

type ShipmentStatus = "All" | "Active" | "Booked" | "In Transit" | "Out for Delivery" | "Delivered" | "Delayed" | "Exception" | "Returned" | "Cancelled";
type ShipmentSortKey = "courierReference" | "booked" | "consignor" | "consignee" | "pieces" | "weight" | "courier" | "eta" | "status";

const shipmentColumns: { key: ShipmentSortKey; label: string }[] = [
  { key: "courierReference", label: "Courier reference" },
  { key: "booked", label: "Booking date" },
  { key: "consignor", label: "Consignor" },
  { key: "consignee", label: "Consignee" },
  { key: "pieces", label: "No. of box" },
  { key: "weight", label: "Declared weight" },
  { key: "courier", label: "Courier" },
  { key: "eta", label: "ETA" },
  { key: "status", label: "Status" },
];
type ShipmentRow = { id: string; pssTracking: string; storedPssReference: string; displayReferenceLabel: string; invoiceNumber?: string; trackingQuery: string; courierTracking: string; courierReferenceLabel: string; orderId?: string; pur?: string; lr?: string; masterAwb?: string; boxAwbs: string[]; dimensionsJson?: string; providerBookingId?: string; providerPickupId?: string; providerSyncStatus?: string; providerFailureReason?: string; consignor: string; consignorAddress?: string; consignee: string; consigneeAddress?: string; courier: string; status: Exclude<ShipmentStatus, "All" | "Active">; nextAction: string; pieces: number; weight: string; overrideWeight?: string; eta: string; booked: string; podDocumentId?: string; invoiceDocumentId?: string };

const statuses: ShipmentStatus[] = ["All", "Active", "Booked", "In Transit", "Out for Delivery", "Delivered", "Delayed", "Exception", "Returned", "Cancelled"];
const activeStatuses = new Set(["Booked", "In Transit", "Out for Delivery", "Delayed", "Exception"]);
// In the client-facing All Shipments view, a provider-confirmed pickup is already
// moving through the network. Keep pickup scheduling semantics in Pickup Requests,
// but present picked_up shipments as In Transit here.
const mapStatus = (value: unknown): ShipmentRow["status"] => toClientShipmentStatus(value);
const latestTrackingStatus = (value: unknown) => { if (!Array.isArray(value)) return undefined; const latest = [...value].reverse().find((event) => event && typeof event === "object" && String((event as Record<string, unknown>).status ?? "").trim()); return latest && typeof latest === "object" ? String((latest as Record<string, unknown>).status) : undefined; };
const textValue = (value: unknown) => String(value ?? "").trim();
const artifactBase64s = (value: unknown): string[] => { if (!value) return []; if (Array.isArray(value)) return value.flatMap(artifactBase64s); if (typeof value !== "object") return []; const record = value as Record<string, unknown>; const direct = ["content_base64", "base64", "data"].flatMap((key) => typeof record[key] === "string" ? [record[key] as string] : []); return direct.length ? direct : Object.values(record).flatMap(artifactBase64s); };
const artifactField = (value: unknown, keys: string[]): string | undefined => { if (!value || typeof value !== "object") return undefined; if (Array.isArray(value)) { for (const item of value) { const found = artifactField(item, keys); if (found) return found; } return undefined; } const record = value as Record<string, unknown>; for (const key of keys) if (typeof record[key] === "string" && record[key]) return record[key] as string; for (const child of Object.values(record)) { const found = artifactField(child, keys); if (found) return found; } return undefined; };
const artifactUrl = (value: unknown): string | undefined => { if (typeof value === "string") return /^https?:\/\//i.test(value) ? value : undefined; if (Array.isArray(value)) { for (const item of value) { const found = artifactUrl(item); if (found) return found; } return undefined; } if (!value || typeof value !== "object") return undefined; const record = value as Record<string, unknown>; for (const key of ["download_url", "downloadUrl", "file_url", "fileUrl", "url", "link"]) { const found = artifactUrl(record[key]); if (found) return found; } for (const child of Object.values(record)) { const found = artifactUrl(child); if (found) return found; } return undefined; };
const downloadBase64 = (name: string, base64: string, type: string) => { const normalized = base64.includes(",") ? base64.slice(base64.indexOf(",") + 1) : base64; const bytes = Uint8Array.from(atob(normalized), (character) => character.charCodeAt(0)); const url = URL.createObjectURL(new Blob([bytes], { type })); const link = document.createElement("a"); link.href = url; link.download = name; link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 500); };
const base64Bytes = (value: string) => { const normalized = value.includes(",") ? value.slice(value.indexOf(",") + 1) : value; return Uint8Array.from(atob(normalized), (character) => character.charCodeAt(0)); };
const parseBoxAwbs = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.map(textValue).filter(Boolean);
  if (typeof value !== "string" || !value.trim()) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(textValue).filter(Boolean) : [];
  } catch {
    return [];
  }
};
const dimensionsForExport = (value: unknown) => {
  if (typeof value !== "string" || !value.trim()) return "";
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return "";
    return parsed.map((item) => {
      if (!item || typeof item !== "object") return "";
      const row = item as Record<string, unknown>;
      const quantity = Number(row.quantity ?? row.box_count ?? row.pieces ?? 1);
      const length = row.length ?? row.length_cm;
      const width = row.width ?? row.width_cm ?? row.breadth;
      const height = row.height ?? row.height_cm;
      const unit = textValue(row.unit ?? row.dimension_unit) || "cm";
      if (![length, width, height].every((part) => Number.isFinite(Number(part)) && Number(part) > 0)) return "";
      return `${Number.isFinite(quantity) && quantity > 0 ? quantity : 1} × ${length} × ${width} × ${height} ${unit}`;
    }).filter(Boolean).join("; ");
  } catch {
    return "";
  }
};
const csvCell = (value: unknown) => {
  const raw = String(value ?? "");
  const safe = typeof value === "string" && /^[\s\u0000-\u001f]*[=+\-@＝＋－＠]/u.test(raw) ? "'" + raw : raw;
  return '"' + safe.replaceAll('"', '""') + '"';
};
const shipmentReferences = (row: Record<string, unknown>) => {
  const lr = textValue(row.lr_number);
  const masterAwb = textValue(row.master_awb);
  const orderId = textValue(row.order_id);
  const pssReference = textValue(row.pss_reference);
  const pur = textValue(row.pickup_reference);
  const legacy = textValue(row.tracking_number || row.provider_reference);
  const providerReference = lr || masterAwb || legacy;
  return { lr, masterAwb, orderId, pssReference, pur, legacy, providerReference, value: providerReference || "Awaiting LR", label: lr ? "LR" : masterAwb ? "Master AWB" : legacy ? "Provider reference" : "LR pending" };
};
const nextActionFor = (status: ShipmentRow["status"], providerSyncStatus: string | undefined, hasProviderReference: boolean) => {
  const sync = providerSyncStatus?.toLowerCase();
  if (sync === "failed" || sync === "error") return "Retry courier update";
  if (sync === "pending" || sync === "provider_pending") return "Awaiting courier confirmation";
  if (status === "Exception") return "Review exception";
  if (status === "Delayed") return "Review delivery delay";
  if (status === "Booked" && !hasProviderReference) return "Awaiting courier reference";
  if (status === "Booked") return "Schedule pickup";
  if (status === "In Transit" || status === "Out for Delivery") return "Monitor tracking";
  if (status === "Returned") return "Review return movement";
  return status === "Delivered" ? "No action required" : "Review shipment";
};
const hasProviderReference = (row: ShipmentRow) => Boolean(row.lr || row.masterAwb || row.courierTracking);
const visibleStatusLabel = (row: ShipmentRow) => row.status === "Booked" && row.providerSyncStatus !== "failed" && !hasProviderReference(row) ? "Awaiting LR/AWB" : row.status;
const canDeleteShipment = (row: ShipmentRow) => (row.status === "Cancelled" || row.status === "Exception") && !hasProviderReference(row);
const canCancelShipment = (row: ShipmentRow) => row.status === "Booked" || row.status === "Exception";

const statusStyles: Record<ShipmentRow["status"], string> = {
  Booked: "bg-blue-500/10 text-blue-700 dark:text-blue-300", "In Transit": "bg-sky-500/10 text-sky-700 dark:text-sky-300", "Out for Delivery": "bg-amber-500/10 text-amber-700 dark:text-amber-300", Delivered: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300", Delayed: "bg-amber-500/10 text-amber-700 dark:text-amber-300", Exception: "bg-destructive/10 text-destructive", Returned: "bg-violet-500/10 text-violet-700 dark:text-violet-300", Cancelled: "bg-muted text-muted-foreground",
};
const mapShipmentRow = (row: Record<string, unknown>): ShipmentRow => { const reference = shipmentReferences(row); const internalId = String(row.id ?? ""); const identity = clientShipmentIdentity(row); const displayReference = identity.display; const trackingQuery = internalId; const providerStatus = latestTrackingStatus(row.tracking_events); const effectiveSourceStatus = providerStatus || row.status; const status = isDelayedShipment(row.edd, effectiveSourceStatus) ? "Delayed" : mapStatus(effectiveSourceStatus); const providerSyncStatus = textValue(row.provider_sync_status) || undefined; const origin = String(row.origin ?? "Not provided"); const destination = String(row.destination ?? row.consignee ?? "Not provided"); const consignor = clientAddressDetails(row.origin_address_json, origin); const consignee = clientAddressDetails(row.destination_address_json, destination); const weights = shipmentWeightRecord(row); return { id: internalId, pssTracking: displayReference, storedPssReference: identity.pss, displayReferenceLabel: identity.displayLabel, invoiceNumber: identity.invoice || undefined, trackingQuery, courierTracking: reference.providerReference, courierReferenceLabel: reference.label, orderId: identity.order || undefined, pur: reference.pur || undefined, lr: reference.lr || undefined, masterAwb: reference.masterAwb || undefined, boxAwbs: parseBoxAwbs(row.box_awbs_json), dimensionsJson: textValue(row.dimensions_json) || undefined, providerBookingId: textValue(row.provider_booking_id) || undefined, providerPickupId: textValue(row.provider_pickup_id) || undefined, providerSyncStatus, providerFailureReason: textValue(row.provider_failure_reason) || undefined, consignor: consignor.name, consignorAddress: consignor.address || undefined, consignee: consignee.name, consigneeAddress: consignee.address || undefined, courier: publicCourierName(row.provider, row.account_name), status, nextAction: nextActionFor(status, providerSyncStatus, Boolean(reference.providerReference)), pieces: Number(row.pieces ?? 1), weight: recordedWeightLabel(weights.declaredKg, "—"), overrideWeight: weights.overrideKg !== null ? recordedWeightLabel(weights.overrideKg) : undefined, eta: formatDate(row.edd), booked: formatDate(row.created_at), podDocumentId: textValue(row.pod_document_id) || undefined, invoiceDocumentId: textValue(row.invoice_document_id) || undefined }; };

export default function AllShipments() {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<ShipmentStatus>("All");
  const [sort, setSort] = useState<{ key: ShipmentSortKey; direction: "asc" | "desc" }>({ key: "booked", direction: "desc" });
  const [rows, setRows] = useState<ShipmentRow[]>([]);
  const [notice, setNotice] = useState("");
  const [loadError, setLoadError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [staleData, setStaleData] = useState(false);
  const [offset, setOffset] = useState(0); const [hasMore, setHasMore] = useState(false); const [loadingMore, setLoadingMore] = useState(false);
  const [serverTotal, setServerTotal] = useState<number | null>(null); const [serverStatusCounts, setServerStatusCounts] = useState<Record<string, number>>({});
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [selectingAll, setSelectingAll] = useState(false);
  const generation = useRef(0);
  const paging = useRef(false);
  const [readyScope, setReadyScope] = useState("");
  const trimmedQuery = normalizeShipmentSearch(query);
  const scope = JSON.stringify([trimmedQuery, status, reloadKey]);
  const ready = readyScope === scope;
  const pageUrl = (pageOffset: number) => clientShipmentRegisterUrl(trimmedQuery, status, pageOffset);
  type Page = { data: Array<Record<string, unknown>>; stale_data?: boolean; pagination?: { next_offset?: number; has_more?: boolean; total?: number; status_counts?: Record<string, number> } };
  useEffect(() => {
    const current = ++generation.current;
    paging.current = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    setLoadError(""); setSelectedIds(new Set()); setOpenMenu(null);
    setLoadingMore(false); setSelectingAll(false);
    const timeout = window.setTimeout(() => {
      void pssApi<Page>(pageUrl(0)).then((result) => {
        if (generation.current !== current) return;
        setRows((result.data ?? []).map(mapShipmentRow));
        setOffset(Number(result.pagination?.next_offset ?? (result.data ?? []).length));
        setHasMore(Boolean(result.pagination?.has_more));
        setServerTotal(typeof result.pagination?.total === "number" ? result.pagination.total : null);
        setServerStatusCounts(result.pagination?.status_counts ?? {});
        setStaleData(result.stale_data === true);
        setNotice(result.stale_data ? "Showing the last available shipment list. Refresh before acting." : "");
        setReadyScope(scope);
      }).catch((error) => {
        if (generation.current !== current) return;
        const details = getPssErrorDetails(error, "We could not load the shipment list. Please try again.");
        setLoadError(details.message); setNotice(details.message); setStaleData(false);
        setRows([]); setOffset(0); setHasMore(false); setReadyScope(scope);
      }).finally(() => { if (generation.current === current) setLoading(false); });
    }, trimmedQuery ? 250 : 0);
    return () => { window.clearTimeout(timeout); ++generation.current; };
    // pageUrl is derived solely from the captured filter scope.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);
  useEffect(() => {
    const refresh = () => { ++generation.current; setReloadKey((value) => value + 1); };
    const onFocus = () => { if (document.visibilityState === "visible") refresh(); };
    const unsubscribe = subscribePssDataSync(refresh);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    const interval = window.setInterval(onFocus, 60_000);
    return () => { unsubscribe(); window.removeEventListener("focus", onFocus); document.removeEventListener("visibilitychange", onFocus); window.clearInterval(interval); };
  }, []);
  const loadMore = async () => {
    if (!ready || staleData || paging.current || !hasMore) return;
    const current = generation.current;
    paging.current = true; setLoadingMore(true);
    try {
      const result = await pssApi<Page>(pageUrl(offset));
      if (generation.current !== current) return;
      if (result.stale_data) throw new Error("Refresh to load more shipments.");
      const nextRows = (result.data ?? []).map(mapShipmentRow);
      const nextOffset = Number(result.pagination?.next_offset ?? offset + nextRows.length);
      setRows((old) => [...old, ...nextRows.filter((next) => !old.some((existing) => existing.id === next.id))]);
      setOffset(nextOffset); setHasMore(nextOffset > offset && Boolean(result.pagination?.has_more));
    } catch (error) {
      if (generation.current === current) setNotice(getPssErrorDetails(error, "More shipments could not be loaded.").message);
    } finally {
      if (generation.current === current) { paging.current = false; setLoadingMore(false); }
    }
  };
  const statusCount = (statusName: ShipmentStatus) => { if (!Object.keys(serverStatusCounts).length) return statusName === "All" ? rows.length : statusName === "Active" ? rows.filter((row) => activeStatuses.has(row.status)).length : rows.filter((row) => row.status === statusName).length; const key = statusName.toLowerCase().replaceAll(" ", "_"); if (statusName === "All") return Object.entries(serverStatusCounts).reduce((total, [name, count]) => name === "delayed" ? total : total + count, 0); if (statusName === "Booked") return ["created", "booked", "provider_pending", "manifested"].reduce((sum, keyName) => sum + Number(serverStatusCounts[keyName] ?? 0), 0); if (statusName === "Active") return countActiveShipmentStatuses(serverTotal ?? rows.length, serverStatusCounts); if (statusName === "In Transit") return Number(serverStatusCounts.picked_up ?? 0) + Number(serverStatusCounts.in_transit ?? 0); if (statusName === "Returned") return Number(serverStatusCounts.rto ?? 0) + Number(serverStatusCounts.returned ?? 0); return Number(serverStatusCounts[key] ?? 0); };
  const counts = statuses.reduce<Record<ShipmentStatus, number>>((result, item) => { result[item] = statusCount(item); return result; }, {} as Record<ShipmentStatus, number>);
  const toggleSort = (key: ShipmentSortKey) => setSort((current) => current.key === key ? { key, direction: current.direction === "asc" ? "desc" : "asc" } : { key, direction: "asc" });
  const sortValue = (row: ShipmentRow, key: ShipmentSortKey) => {
    if (key === "pieces") return row.pieces;
    if (key === "weight") return Number.parseFloat(row.weight) || 0;
    if (key === "booked") return Date.parse(row.booked) || 0;
    if (key === "courierReference") return row.lr || row.masterAwb || row.courierTracking || "";
    return row[key];
  };
  const filtered = (ready ? [...rows] : []).sort((left, right) => {
    const leftValue = sortValue(left, sort.key);
    const rightValue = sortValue(right, sort.key);
    const comparison = typeof leftValue === "number" && typeof rightValue === "number"
      ? leftValue - rightValue
      : String(leftValue).localeCompare(String(rightValue), undefined, { numeric: true, sensitivity: "base" });
    return sort.direction === "asc" ? comparison : -comparison;
  });
  const selectedRows = staleData || selectingAll ? [] : filtered.filter((row) => selectedIds.has(row.id));
  const downloadShipmentData = () => {
    if (!selectedRows.length) return;
    const headers = ["pss_tracking", "consignor", "consignee", "pieces", "weight_kg", "dimensions", "box_awbs", "status", "client_order_reference", "submitted_invoice_reference", "internal_shipment_id"];
    const lines = [headers, ...selectedRows.map((row) => [row.storedPssReference ?? "", row.consignor, row.consignee, row.pieces, row.weight === "—" ? "" : row.weight.replace(/\s*kg$/i, ""), dimensionsForExport(row.dimensionsJson), row.boxAwbs.join("; "), row.status, row.orderId ?? "", row.invoiceNumber ?? "", row.id ?? ""])].map((line) => line.map(csvCell).join(","));
    const blob = new Blob(["\uFEFF", lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob); const link = document.createElement("a"); link.href = url; link.download = "pss-shipments.csv"; link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 500);
    setNotice(`${selectedRows.length} shipment${selectedRows.length === 1 ? "" : "s"} exported.`);
  };
  const cancellableRows = selectedRows.filter(canCancelShipment);
  const deletableRows = selectedRows.filter(canDeleteShipment);
  const allVisibleSelected = filtered.length > 0 && filtered.every((row) => selectedIds.has(row.id));
  const toggleSelected = (id: string) => setSelectedIds((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const toggleAllVisible = () => setSelectedIds((current) => { const next = new Set(current); if (allVisibleSelected) filtered.forEach((row) => next.delete(row.id)); else filtered.forEach((row) => next.add(row.id)); return next; });
  const selectAllMatching = async () => {
    if (!ready || staleData || !hasMore || paging.current) return;
    const current = generation.current;
    paging.current = true; setSelectingAll(true); setNotice("Loading all shipments in this filter…");
    try {
      const matches = new Map<string, ShipmentRow>(); let pageOffset = 0; let more = true;
      while (more) {
        const result = await pssApi<Page>(pageUrl(pageOffset));
        if (generation.current !== current) return;
        if (result.stale_data) throw new Error("Refresh before selecting shipments.");
        const pageRows = (result.data ?? []).map(mapShipmentRow);
        pageRows.forEach((row) => matches.set(row.id, row));
        const nextOffset = Number(result.pagination?.next_offset ?? pageOffset + pageRows.length);
        more = Boolean(result.pagination?.has_more);
        if (more && !(nextOffset > pageOffset)) throw new Error("Shipment pagination stalled; no selection was applied.");
        pageOffset = nextOffset;
      }
      const matchingRows = [...matches.values()];
      setRows(matchingRows); setOffset(pageOffset); setHasMore(false);
      setSelectedIds(new Set(matches.keys())); setNotice(`${matches.size} shipments selected in this filter.`);
    } catch (error) {
      if (generation.current === current) setNotice(getPssErrorDetails(error, "All shipments in this filter could not be selected.").message);
    } finally {
      if (generation.current === current) { paging.current = false; setSelectingAll(false); }
    }
  };
  const downloadDocument = async (row: ShipmentRow, documentId: string | undefined, label: string) => {
    if (!documentId) return;
    try {
      const { blob } = await pssApiFile(`/v1/documents/${encodeURIComponent(documentId)}`);
      const url = URL.createObjectURL(blob); const link = document.createElement("a"); link.href = url; link.download = `${label}-${row.pssTracking}.pdf`; link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 500); setNotice(`${label} downloaded.`);
    } catch (error) { setNotice(`${label} download failed: ${getPssErrorDetails(error, `The ${label.toLowerCase()} could not be downloaded.`).message}`); }
  };
  const downloadPod = async (row: ShipmentRow) => {
    setOpenMenu(null);
    setNotice("Downloading POD from Delhivery…");
    try {
      if (row.podDocumentId) { await downloadDocument(row, row.podDocumentId, "POD"); return; }
      const result = await pssApi<{ data?: { artifact?: unknown } }>(`/v1/shipments/${encodeURIComponent(row.id)}/document?doc_type=LM_POD`);
      const artifact = result.data?.artifact;
      const base64 = artifactBase64s(artifact).map((value) => value.replace(/^data:[^;]+;base64,/, "")).find((value) => /^[A-Za-z0-9+/=\r\n]+$/.test(value) && value.length > 100);
      const directUrl = artifactUrl(artifact);
      if (base64) { downloadBase64(`POD-${row.pssTracking}.pdf`, base64, artifactField(artifact, ["content_type", "contentType", "mime_type", "mimeType"]) ?? "application/pdf"); setNotice("POD downloaded."); return; }
      if (directUrl) { const link = document.createElement("a"); link.href = directUrl; link.download = `POD-${row.pssTracking}`; link.target = "_blank"; link.rel = "noopener noreferrer"; link.click(); setNotice("POD download started."); return; }
      throw new Error("Delhivery returned no POD document");
    } catch (error) { setNotice(`POD download failed: ${getPssErrorDetails(error, "The POD could not be downloaded.").message}`); }
  };
  const fetchProviderArtifact = async (row: ShipmentRow, kind: "lr-copy" | "document") => {
    // Do not restrict LR copies to SHIPPER COPY. Delhivery's LR response is
    // the complete multi-page document (Shipper Copy, LM POD, Recipient Copy).
    const query = kind === "lr-copy" ? "" : "?doc_type=LM_POD";
    const result = await pssApi<{ data?: { artifact?: unknown } }>(`/v1/shipments/${encodeURIComponent(row.id)}/${kind}${query}`);
    const artifact = result.data?.artifact;
    const base64 = artifactBase64s(artifact).map((value) => value.replace(/^data:[^;]+;base64,/, "")).find((value) => /^[A-Za-z0-9+/=\r\n]+$/.test(value) && value.length > 100);
    const directUrl = artifactUrl(artifact);
    const label = kind === "lr-copy" ? "LR" : "POD";
    if (base64) { const pdfValues = kind === "lr-copy" ? artifactBase64s(artifact).map((value) => value.replace(/^data:[^;]+;base64,/, "")).filter((value) => /^[A-Za-z0-9+/=\r\n]+$/.test(value) && value.length > 100) : [base64]; const bytes = kind === "lr-copy" && pdfValues.length > 1 ? await mergeProviderPdfs(pdfValues) : base64Bytes(base64); const blob = new Blob([bytes.buffer as ArrayBuffer], { type: artifactField(artifact, ["content_type", "contentType", "mime_type", "mimeType"]) ?? "application/pdf" }); if (!blob.size) throw new Error(`Delhivery returned an empty ${label} document`); return { name: `${label}-${row.pssTracking}.pdf`, blob }; }
    if (directUrl) { const response = await fetch(directUrl); if (!response.ok) throw new Error(`Unable to fetch ${label} document`); const blob = await response.blob(); if (!blob.size) throw new Error(`Delhivery returned an empty ${label} document`); return { name: `${label}-${row.pssTracking}.pdf`, blob }; }
    throw new Error(`Delhivery returned no ${label} document`);
  };
  const downloadLr = async (row: ShipmentRow) => {
    setOpenMenu(null);
    setNotice("Downloading LR from Delhivery…");
    try {
      const { blob, name } = await fetchProviderArtifact(row, "lr-copy");
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 500);
      setNotice("LR downloaded from Delhivery.");
    } catch (error) {
      setNotice(`LR download failed: ${getPssErrorDetails(error, "The LR could not be downloaded from Delhivery.").message}`);
    }
  };
  const retryBooking = async (row: ShipmentRow) => {
    if (shipmentBookingAction(row) !== "retry") return;
    setOpenMenu(null);
    setNotice("Retrying Delhivery booking…");
    try {
      const result = await pssApi<{ data?: { status?: string; lr_number?: string | null; master_awb?: string | null; message?: string } }>(`/v1/shipments/${encodeURIComponent(row.id)}/retry-booking`, { method: "POST" });
      const data = result.data;
      setNotice(data?.lr_number || data?.master_awb ? `Booking accepted by Delhivery (${data.lr_number || data.master_awb}).` : data?.message || "Booking retry accepted; waiting for Delhivery confirmation.");
      setReloadKey((value) => value + 1);
    } catch (error) {
      setNotice(`Booking retry failed: ${getPssErrorDetails(error, "Delhivery did not accept the booking retry.").message}`);
      setReloadKey((value) => value + 1);
    }
  };
  const runBulkDocumentDownload = async (kind: "lr-copy" | "document") => {
    const label = kind === "lr-copy" ? "LR" : "POD";
    if (!selectedRows.length) return;
    setOpenMenu(null); setNotice(`Downloading ${label} documents…`);
    const files: Array<{ name: string; blob: Blob }> = []; let failed = 0; const current = generation.current;
    for (const row of selectedRows) { if (generation.current !== current) return; try { if (kind === "document" && row.podDocumentId) { const { blob } = await pssApiFile(`/v1/documents/${encodeURIComponent(row.podDocumentId)}`); if (!blob.size) throw new Error("Empty document"); files.push({ name: `POD-${row.pssTracking}.pdf`, blob }); } else files.push(await fetchProviderArtifact(row, kind)); } catch { failed += 1; } }
    if (generation.current !== current) return;
    if (files.length) { const entries = Object.fromEntries(await Promise.all(files.map(async (file) => [file.name, new Uint8Array(await file.blob.arrayBuffer())] as const))); if (generation.current !== current) return; const archive = new Blob([zipSync(entries)], { type: "application/zip" }); const url = URL.createObjectURL(archive); const link = document.createElement("a"); link.href = url; link.download = `PSS-${label.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.zip`; link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 500); }
    setNotice(`${label}: ${files.length} added to ZIP${failed ? `, ${failed} unavailable` : ""}.`);
  };
  const cancelSelected = async () => {
    if (!selectedRows.length) return;
    if (!cancellableRows.length) { setNotice("Nothing selected can be cancelled. Only booked or exception shipments can be cancelled."); return; }
    const skipped = selectedRows.length - cancellableRows.length;
    if (!window.confirm(`Cancel ${cancellableRows.length} eligible shipment${cancellableRows.length === 1 ? "" : "s"}?${skipped ? ` ${skipped} selected shipment${skipped === 1 ? " is" : "s are"} not cancellable and will be kept.` : ""}`)) return;
    setNotice("Cancelling selected shipments…"); let success = 0; let failed = 0; const current = generation.current;
    for (const row of cancellableRows) { if (generation.current !== current) return; try { await pssApi(`/v1/shipments/${encodeURIComponent(row.id)}`, { method: "PATCH", body: JSON.stringify({ status: "cancelled" }) }); success += 1; } catch { failed += 1; } }
    if (generation.current !== current) return;
    setSelectedIds(new Set()); setNotice(`Cancelled ${success} shipment${success === 1 ? "" : "s"}${failed ? `; ${failed} could not be cancelled` : ""}${skipped ? `; ${skipped} selected shipment${skipped === 1 ? " was" : "s were"} kept` : ""}. Select the cancelled rows again to delete eligible records.`); setReloadKey((value) => value + 1);
  };
  const deleteSelected = async () => {
    if (!selectedRows.length) return;
    if (!deletableRows.length) { setNotice("Nothing selected can be deleted. Only cancelled or failed shipments without courier references can be permanently deleted."); return; }
    const skipped = selectedRows.length - deletableRows.length;
    if (!window.confirm(`Permanently delete ${deletableRows.length} eligible shipment${deletableRows.length === 1 ? "" : "s"} from the database?${skipped ? ` ${skipped} selected shipment${skipped === 1 ? " is" : "s are"} not eligible and will be kept.` : ""} This cannot be undone.`)) return;
    setNotice("Deleting selected local shipment records…"); let success = 0; let failed = 0; const current = generation.current;
    for (const row of deletableRows) { if (generation.current !== current) return; try { await pssApi(`/v1/shipments/${encodeURIComponent(row.id)}`, { method: "DELETE" }); success += 1; } catch { failed += 1; } }
    if (generation.current !== current) return;
    setSelectedIds(new Set()); setNotice(`Deleted ${success} shipment${success === 1 ? "" : "s"}${failed ? `; ${failed} could not be deleted` : ""}${skipped ? `; ${skipped} selected shipment${skipped === 1 ? " was" : "s were"} kept because they are not eligible` : ""}.`); setReloadKey((value) => value + 1);
  };
  if (loading && !rows.length && !trimmedQuery && reloadKey === 0 && status === "All" && !ready) return <div className="flex h-[calc(100dvh-6.5rem)] min-h-0 w-full flex-col gap-3" role="status" aria-label="Loading shipments" aria-busy="true"><SkeletonInput /><Skeleton className="h-11 w-full rounded-xl" /><SkeletonText className="w-96" /><SkeletonTable rows={8} columns={10} className="min-h-0 flex-1" /></div>;

  return <div className="flex h-[calc(100dvh-6.5rem)] min-h-0 w-full flex-col gap-3 overflow-hidden">
    <button type="button" onClick={downloadShipmentData} disabled={!selectedRows.length} className="self-start rounded-md border border-border px-2 py-1 text-xs font-semibold hover:bg-accent disabled:opacity-50">Download shipment data</button>
    <div className="relative flex min-w-0 items-center rounded-lg border border-input bg-background focus-within:border-primary focus-within:ring-4 focus-within:ring-primary/10"><Search className="ml-3 size-4 shrink-0 text-muted-foreground" /><input aria-label="Search all shipments" value={query} maxLength={120} onChange={(event) => { if (normalizeShipmentSearch(event.target.value) !== trimmedQuery) ++generation.current; setQuery(event.target.value); }} placeholder="Search shipments, references, customers, or cities…" className="h-10 min-w-0 flex-1 bg-transparent px-2 text-sm outline-none placeholder:text-muted-foreground/70" />{query && <button type="button" aria-label="Clear search" onClick={() => setQuery("")} className="mr-2 rounded p-1 text-muted-foreground hover:bg-accent"><X className="size-3.5" /></button>}</div>
    <div className="flex min-h-0 overflow-x-auto rounded-xl border border-border bg-muted/40 p-1" role="tablist" aria-label="Shipment status filters">{statuses.map((item) => <button key={item} type="button" role="tab" aria-selected={status === item} onClick={() => { if (item !== status) ++generation.current; setStatus(item); }} className={cn("inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition", status === item ? "bg-background text-foreground shadow-xs ring-1 ring-border" : "text-muted-foreground hover:bg-background/70 hover:text-foreground")}><span>{item}</span><span className={cn("text-[11px] tabular-nums", status === item ? "text-primary" : "text-muted-foreground/80")}>{counts[item]}</span></button>)}</div>
    <p className="-mt-1 px-1 text-[11px] text-muted-foreground">Active is a rollup of open statuses and overlaps with Booked, In Transit, Exception, and other active categories; use All for the mutually exclusive total.</p>
<div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-card shadow-xs"><div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3 text-xs text-muted-foreground"><span className="hidden sm:inline">Select shipments to run bulk actions · Showing {rows.length}{hasMore ? "+" : ""}</span><div className="flex flex-wrap items-center gap-2">{selectedRows.length > 0 && <><span className="font-semibold text-foreground">{selectedRows.length} selected</span>{hasMore && allVisibleSelected && <button type="button" onClick={() => void selectAllMatching()} disabled={selectingAll} className="rounded-md border border-primary/50 px-2 py-1 font-semibold text-primary hover:bg-primary/10 disabled:opacity-50">{selectingAll ? "Selecting all…" : "Select all matching"}</button>}<button type="button" disabled={!cancellableRows.length} title={cancellableRows.length ? "Cancel booked or exception shipments" : "Only booked or exception shipments can be cancelled"} onClick={() => void cancelSelected()} className="rounded-md border border-border px-2 py-1 font-semibold hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50">Cancel selected{cancellableRows.length && cancellableRows.length !== selectedRows.length ? ` (${cancellableRows.length} eligible)` : ""}</button><button type="button" disabled={!deletableRows.length} title={deletableRows.length ? "Permanently delete eligible cancelled or failed shipments without courier references" : "Only cancelled or failed shipments without courier references can be deleted"} onClick={() => void deleteSelected()} className="rounded-md border border-destructive/50 px-2 py-1 font-semibold text-destructive hover:bg-destructive/10 disabled:cursor-not-allowed disabled:opacity-50">Delete{deletableRows.length && deletableRows.length !== selectedRows.length ? ` (${deletableRows.length} eligible)` : ""}</button><button type="button" onClick={() => void runBulkDocumentDownload("lr-copy")} className="rounded-md border border-border px-2 py-1 font-semibold hover:bg-accent">Download WayBill</button><button type="button" onClick={() => void runBulkDocumentDownload("document")} className="rounded-md border border-border px-2 py-1 font-semibold hover:bg-accent">Download POD</button></>}{notice && <span role={staleData ? "status" : "alert"} className={staleData ? "text-amber-700 dark:text-amber-300" : "text-destructive"}>{notice}</span>}</div></div>{filtered.length ? <div className="min-h-0 flex-1 overflow-auto" onScroll={(event) => { const element = event.currentTarget; if (element.scrollTop + element.clientHeight >= element.scrollHeight - 180) void loadMore(); }}><table className="w-full min-w-[1220px] text-left text-xs"><thead className="sticky top-0 z-10 bg-muted/95 text-[10px] uppercase tracking-wider text-muted-foreground backdrop-blur"><tr><th className="w-10 px-4 py-3"><input type="checkbox" aria-label="Select all visible shipments" checked={allVisibleSelected} onChange={toggleAllVisible} /></th>{shipmentColumns.map((column) => <th key={column.key} className="px-4 py-3 font-semibold"><button type="button" onClick={() => toggleSort(column.key)} className="inline-flex items-center gap-1 hover:text-foreground">{column.label}{sort.key === column.key ? (sort.direction === "asc" ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />) : <span aria-hidden="true">↕</span>}</button></th>)}<th className="px-4 py-3 font-semibold" aria-label="Actions" /></tr></thead><tbody className="divide-y divide-border/70">{filtered.map((row) => <tr key={`${row.id}-${row.courierTracking}`} className="transition hover:bg-accent/30"><td className="px-4 py-3"><input type="checkbox" aria-label={`Select shipment ${row.pssTracking}`} checked={selectedIds.has(row.id)} onChange={() => toggleSelected(row.id)} /></td><td className="px-4 py-3 font-mono font-semibold"><a href={`/dashboard/shipmentTracking?id=${encodeURIComponent(row.trackingQuery)}`} className={cn("inline-flex items-center gap-1.5", row.lr ? "hover:text-primary" : "text-muted-foreground")}>{row.courierTracking || (row.pssTracking ? `${row.displayReferenceLabel}: ${row.pssTracking}` : "Awaiting LR")}<PackageSearch className="size-3.5" /></a>{row.courierTracking && row.pssTracking && row.courierTracking !== row.pssTracking && <span className="block text-muted-foreground">{row.displayReferenceLabel}: {row.pssTracking}</span>}{row.invoiceNumber && <span className="block text-muted-foreground">Submitted invoice: {row.invoiceNumber}</span>}</td><td className="px-4 py-3 text-muted-foreground">{row.booked}</td><td className="max-w-[190px] px-4 py-3 font-medium" title={row.consignor}><span className="block truncate">{row.consignor}</span>{row.consignorAddress && <span className="mt-1 block truncate text-[10px] font-normal text-muted-foreground/70" title={row.consignorAddress}>{row.consignorAddress}</span>}</td><td className="max-w-[190px] px-4 py-3 font-medium" title={row.consignee}><span className="block truncate">{row.consignee}</span>{row.consigneeAddress && <span className="mt-1 block truncate text-[10px] font-normal text-muted-foreground/70" title={row.consigneeAddress}>{row.consigneeAddress}</span>}</td><td className="px-4 py-3">{row.pieces}</td><td className="px-4 py-3">{row.weight}{row.overrideWeight && <span className="block text-[10px] text-muted-foreground">Recorded adjustment: {row.overrideWeight}</span>}</td><td className="px-4 py-3">{row.courier}</td><td className="px-4 py-3">{row.eta}</td><td className="px-4 py-3"><span className={cn("rounded-full px-2 py-1 text-[10px] font-semibold", statusStyles[row.status])}>{visibleStatusLabel(row)}</span></td><td className="relative px-4 py-3 text-right"><div className="inline-flex items-center gap-1">{row.courier.toLowerCase().includes("delhivery") && <DelhiveryLabelMenu shipmentId={row.id} reference={row.courierTracking} boxes={row.pieces} onNotice={setNotice} />}<button type="button" aria-label={`Shipment actions for ${row.pssTracking}`} aria-expanded={openMenu === row.id} onClick={() => setOpenMenu((current) => current === row.id ? null : row.id)} className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"><MoreVertical className="size-4" /></button>{openMenu === row.id && <div className="absolute right-3 top-10 z-30 w-52 rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-xl"><ActionItem icon={<FileText className="size-3.5" />} label="Invoice Download" disabled={!row.invoiceDocumentId} disabledReason="No invoice document attached" onClick={() => { setOpenMenu(null); void downloadDocument(row, row.invoiceDocumentId, "Invoice"); }} /><ActionItem icon={<FileText className="size-3.5" />} label="POD Download" disabled={!row.podDocumentId && row.status !== "Delivered"} disabledReason={row.status === "Delivered" ? "No POD document attached" : "Available after delivery"} onClick={() => void downloadPod(row)} /><ActionItem icon={<LifeBuoy className="size-3.5" />} label="Raise ticket" onClick={() => { setOpenMenu(null); void router.push(`/dashboard/supportTicketCreation?reference=${encodeURIComponent(row.trackingQuery)}`); }} />{shipmentBookingAction(row) === "retry" && <ActionItem icon={<PackageSearch className="size-3.5" />} label="Retry booking" onClick={() => void retryBooking(row)} />}{shipmentBookingAction(row) === "check" && <ActionItem icon={<PackageSearch className="size-3.5" />} label="Check existing booking" onClick={() => { setOpenMenu(null); void router.push(`/dashboard/shipmentTracking?id=${encodeURIComponent(row.trackingQuery)}`); }} />}<ActionItem icon={<Download className="size-3.5" />} label="Download LR" onClick={() => { setOpenMenu(null); void downloadLr(row); }} /></div>}</div></td></tr>)}</tbody></table>{hasMore && <div className="flex flex-col items-center gap-2 border-t border-border p-4"><p className="text-xs text-muted-foreground">More shipments are available.</p><button type="button" onClick={() => void loadMore()} disabled={loadingMore} className="rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50">{loadingMore ? "Loading…" : "Load more shipments"}</button></div>}</div> : <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-5 text-center"><Search className="mb-2 size-5 text-muted-foreground/60" /><p className="text-sm font-semibold">{loading || !ready ? "Loading shipments…" : loadError ? "Shipment list unavailable" : "No shipments found"}</p>{loading || !ready ? <p className="mt-1 max-w-md text-xs text-muted-foreground">Retrieving shipment records.</p> : loadError ? <><p className="mt-1 max-w-md text-xs text-muted-foreground">{loadError}</p><button type="button" onClick={() => setReloadKey((value) => value + 1)} className="mt-3 rounded-lg border border-destructive/30 px-3 py-2 text-xs font-semibold text-destructive hover:bg-destructive/10">Retry shipments</button></> : <p className="mt-1 text-xs text-muted-foreground">Try another search or status.</p>}</div>}</div>
  </div>;
}

function ActionItem({ icon, label, disabled, disabledReason, onClick }: { icon: ReactNode; label: string; disabled?: boolean; disabledReason?: string; onClick: () => void }) {
  return <button type="button" disabled={disabled} title={disabled ? disabledReason : undefined} onClick={onClick} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium transition hover:bg-accent disabled:cursor-not-allowed disabled:text-muted-foreground/45">{icon}<span>{label}</span>{disabled && <span className="ml-auto text-[10px]">{disabledReason ?? "Unavailable"}</span>}</button>;
}
