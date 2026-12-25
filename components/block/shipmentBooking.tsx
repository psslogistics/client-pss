"use client";
import { bulkBookingConfirmation, mergeBulkBookingRetries, runBulkBookingRows, summarizeBulkBookings, type BulkBookingOutcome, type BulkBookingRequest } from "@/lib/bulk-booking-outcomes";
import { indexBulkBookingRows, parseBulkBoxGroups, type BulkBoxDimension } from "@/lib/bulk-booking-rows";
import { parseBulkBookingCsv } from "@/lib/bulk-booking-csv";
import { columnName } from "@/lib/xlsx";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronDown,
  Download,
  FileText,
  Package,
  Ruler,
  ShieldCheck,
  TriangleAlert,
  Upload,
  UserRound,
  X,
} from "lucide-react";
import Dropdown from "@/components/ui/dropdown";
import ConfirmationToast, { type ConfirmationToastTone } from "@/components/ui/confirmationToast";
import { getPssErrorDetails, pssApi as requestPssApi } from "@/lib/pss-api";
import { createClient } from "@/lib/supabase/client";
import { readClientVerificationCache, writeClientVerificationCache, type ClientVerificationStatus } from "@/lib/client-verification-cache";
import { canonicalDelhiveryB2BAccountName, isActiveDelhiveryB2BAccount } from "@/lib/client-pricing-data";
import { distinctWarehouseIds, pickupWarehouseBlock, readExactWarehouse, warehouseManagementHref, type WarehouseRow } from "@/lib/booking-warehouse";
import { PincodeLocationHint, usePincodeLocation } from "@/components/ui/pincodeLocation";

type Address = { line: string; city: string; state: string; pincode: string; country: string };
type Contact = { name: string; phone: string; email: string };
type SavedPickup = { id: string; name: string; address: Address; contact: Contact; provider?: string; providerStatus?: string; providerReference?: string; providerName?: string };
type PinStatus = "idle" | "loading" | "success" | "error";
type PaymentMode = "COD" | "Prepaid";
type RiskType = "owner" | "carrier";
type BulkShipment = {
  id: string;
  sourceRow: number;
  boxLengthCm: string;
  boxWidthCm: string;
  boxHeightCm: string;
  boxGroups: string;
  dimensions: BulkBoxDimension[];
  invoiceNumber: string;
  from: string;
  to: string;
  consignor: string;
  consignee: string;
  consignorPhone: string;
  consigneePhone: string;
  description: string;
  weight: string;
  pieces: string;
  shipmentValue: string;
  ewayBill: File | null;
  ewayBillAvailable: boolean;
  originPincode: string;
  destinationPincode: string;
  originCity: string;
  originState: string;
  destinationCity: string;
  destinationState: string;
  invoiceAvailable: boolean;
  invoice: File | null;
  courier: string;
  paymentMode: PaymentMode;
  codAmount: string;
  dcNumber: string;
  dcDate: string;
  dcSeller: string;
  dcBuyer: string;
  dcValue: string;
  dcReason: string;
  errors: string[];
};
type ChallanData = { number: string; date: string; seller: string; buyer: string; value: string; reason: string; from?: string; to?: string; paymentMode?: PaymentMode; codAmount?: string; invoice?: string };
type ShipmentDetails = { description: string; weight: string; pieces: string; value: string };
type BoxDimension = { length: string; width: string; height: string; boxCount: string };
type PreparedInvoice = { key: string; name: string; content_type: string; body_base64: string; object_key?: string };
type PssQuote = { quote_id: string; provider_account_id?: string; total: number; subtotal: number; gst: number; chargeableWeightKg: number; lane: string; pricing_matrix_fallback?: boolean; pricing_matrix_scope?: string; lines: Array<{ code: string; label: string; amount: number; marker?: "*" }> };
const emptyAddress: Address = { line: "", city: "", state: "", pincode: "", country: "India" };
const emptyContact: Contact = { name: "", phone: "", email: "" };
const cleanSavedAddressLine = (value: unknown) => String(value ?? "").trim().replace(/^,?\s*\d{10}\s*,\s*/u, "").replace(/^,\s*/u, "").trim();
const clientSavedAddressName = (value: unknown) => String(value ?? "Saved address")
  .replace(/\s+-\s+PSS-[A-Za-z0-9-]+/giu, "")
  .replace(/\s{2,}/g, " ")
  .trim() || "Saved address";
const savedAddressRecord = (row: WarehouseRow): SavedPickup => {
  const label = clientSavedAddressName(row.name ?? row.label);
  const parts = label.split(" · ").map((part) => part.trim()).filter(Boolean);
  const pick = (...values: unknown[]) => values.map((value) => String(value ?? "").trim()).find(Boolean) ?? "";
  return { id: String(row.id ?? ""), name: label, address: { line: cleanSavedAddressLine(row.address), city: pick(row.city, parts.length >= 4 ? parts[1] : ""), state: pick(row.state, parts.length >= 4 ? parts[2] : ""), pincode: pick(row.pincode, parts.length >= 4 ? parts[3] : ""), country: pick(row.country, "India") }, contact: { name: pick(row.contact_name, row.contactName, parts.length >= 4 ? parts[0] : ""), phone: pick(row.phone, row.contact), email: pick(row.email) }, provider: pick(row.provider).toLowerCase(), providerStatus: pick(row.provider_status).toLowerCase(), providerReference: pick(row.provider_reference), providerName: pick(row.provider_name) };
};
// Preserve separate provider facilities and retained selections by stable ID.
const delhiveryWarehouses = (rows: SavedPickup[]) => distinctWarehouseIds(rows);
const field = "h-10 w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground outline-none transition placeholder:text-muted-foreground/70 focus:border-primary focus:ring-4 focus:ring-primary/10";
const fileAsBase64 = async (file: File) => {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    const chunkSize = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
    }
    return btoa(binary);
  } catch {
    throw new Error("The selected document could not be read.");
  }
};
const allCouriers = [
  { id: "delhivery", provider: "delhivery", name: "DELHIVERY", service: "PSS rate card applied at booking", eta: "", rate: "PSS pricing", confidence: 0, accountName: "", accountCode: "other", accountId: "", health: "unknown", lastError: "", accent: "bg-violet-500/10 text-violet-600" },
];
const EWAY_THRESHOLD = 50000;
const bulkHeaders = ["from", "to", "origin_city", "origin_state", "origin_pincode", "destination_city", "destination_state", "destination_pincode", "consignor", "consignee", "consignor_phone", "consignee_phone", "description", "weight_kg", "pieces", "shipment_value", "invoice_available", "payment_mode", "cod_amount", "eway_bill_available", "dc_number", "dc_date", "dc_seller", "dc_buyer", "dc_value", "dc_reason", "box_length_cm", "box_width_cm", "box_height_cm", "invoice_number", "box_groups"];

function bulkPackageFields(row: BulkShipment) {
  const pieces = Number(row.pieces);
  const dimensions = row.dimensions;
  return { pieces, dimensions, volumetric_weight_kg: dimensions.reduce((sum, item) => sum + item.length * item.width * item.height * item.quantity / 5000, 0) };
}

function bulkCommercialFields(row: BulkShipment) {
  return {
    // Bulk rows have their own consignor address. The Worker resolves its pickup
    // facility from that exact address; do not reuse the unrelated single-form warehouse.
    payment_mode: row.paymentMode,
    cod_amount: row.paymentMode === "COD" ? Number(row.codAmount) : undefined,
  };
}

const makeBulkRows = (rows: string[][]): BulkShipment[] => {
  return indexBulkBookingRows(rows, bulkHeaders).map(({ headers, cells, sourceRow, duplicateOf }) => {
    const get = (name: string) => cells[headers.indexOf(name)]?.trim() || "";
    const from = get("from");
    const to = get("to");
    const destinationPincode = get("destination_pincode");
    const paymentMode = get("payment_mode").toLowerCase() === "cod" ? "COD" : "Prepaid";
    const sizes = ["box_length_cm", "box_width_cm", "box_height_cm"].map(get);
    const boxes = parseBulkBoxGroups(get("box_groups"), sizes, Number(get("pieces")));
    const invoiceValue = get("invoice_available").toLowerCase();
    const paymentValue = get("payment_mode").toLowerCase();
    const errors = [
      ...(duplicateOf ? [`Same shipment details as row ${duplicateOf}. This row was not selected for booking.`] : []),
      ...(boxes.error ? [boxes.error] : []),
      ...(!from ? ["From address is missing"] : []),
      ...(!to ? ["To address is missing"] : []),
      ...(!get("origin_city") ? ["Origin city is missing"] : []),
      ...(!get("origin_state") ? ["Origin state is missing"] : []),
      ...(!get("destination_city") ? ["Destination city is missing"] : []),
      ...(!get("destination_state") ? ["Destination state is missing"] : []),
      ...(!get("consignor") ? ["Consignor is missing"] : []),
      ...(!get("consignee") ? ["Consignee is missing"] : []),
      ...(!validPhone(normalizePhone(get("consignor_phone"))) ? ["Consignor phone is invalid"] : []),
      ...(!validPhone(normalizePhone(get("consignee_phone"))) ? ["Consignee phone is invalid"] : []),
      ...(!get("description") ? ["Shipment description is missing"] : []),
      ...(!Number.isFinite(Number(get("weight_kg"))) || Number(get("weight_kg")) <= 0 ? ["Weight must be greater than 0"] : []),
      ...(!Number.isSafeInteger(Number(get("pieces"))) || Number(get("pieces")) < 1 || Number(get("pieces")) > 10000 ? ["Pieces must be a whole number from 1 to 10,000"] : []),
      ...(!Number.isFinite(Number(get("shipment_value"))) || Number(get("shipment_value")) <= 0 ? ["Shipment value must be greater than 0"] : []),
      ...(!/^\d{6}$/.test(get("origin_pincode")) ? ["Origin PIN code must be 6 digits"] : []),
      ...(!/^\d{6}$/.test(destinationPincode) ? ["Destination PIN code must be 6 digits"] : []),
      ...(!["yes", "no"].includes(invoiceValue) ? ["invoice_available must be yes or no"] : []),
      ...(!["cod", "prepaid"].includes(paymentValue) ? ["payment_mode must be COD or Prepaid"] : []),
      ...(paymentValue === "cod" && (!Number.isFinite(Number(get("cod_amount"))) || Number(get("cod_amount")) <= 0) ? ["COD amount must be greater than 0"] : []),
      ...(Number(get("shipment_value")) >= EWAY_THRESHOLD ? ["This value requires an E-Way Bill number and file; bulk upload cannot attach those documents. Book this shipment individually."] : []),
    ];
    return { id: `bulk-${sourceRow - 1}`, sourceRow, boxLengthCm: sizes[0], boxWidthCm: sizes[1], boxHeightCm: sizes[2], boxGroups: get("box_groups"), dimensions: boxes.dimensions, invoiceNumber: get("invoice_number"), from, to, consignor: get("consignor"), consignee: get("consignee"), consignorPhone: normalizePhone(get("consignor_phone")), consigneePhone: normalizePhone(get("consignee_phone")), description: get("description"), weight: get("weight_kg"), pieces: get("pieces"), shipmentValue: get("shipment_value"), originPincode: get("origin_pincode"), destinationPincode, originCity: get("origin_city"), originState: get("origin_state"), destinationCity: get("destination_city"), destinationState: get("destination_state"), invoiceAvailable: invoiceValue === "yes", invoice: null, courier: "", paymentMode, codAmount: get("cod_amount"), dcNumber: get("dc_number"), dcDate: get("dc_date"), dcSeller: get("dc_seller"), dcBuyer: get("dc_buyer"), dcValue: get("dc_value"), dcReason: get("dc_reason"), ewayBill: null, ewayBillAvailable: get("eway_bill_available").toLowerCase() === "yes", errors };
  });
};

const downloadText = (name: string, content: string, type = "text/plain") => {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a"); link.href = url; link.download = name; link.click(); URL.revokeObjectURL(url);
};
const documentContentType = (file: File) => { if (["application/pdf", "image/jpeg", "image/png"].includes(file.type)) return file.type; const name = file.name.toLowerCase(); if (name.endsWith(".pdf")) return "application/pdf"; if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "image/jpeg"; if (name.endsWith(".png")) return "image/png"; return null; };
const isAllowedDocument = (file: File | undefined) => Boolean(file && file.size > 0 && file.size <= 10 * 1024 * 1024 && file.name.length <= 200 && documentContentType(file));
const documentHasSignature = async (file: File) => {
  const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const contentType = documentContentType(file);
  if (contentType === "application/pdf") return bytes.length >= 5 && [37, 80, 68, 70, 45].every((value, index) => bytes[index] === value);
  if (contentType === "image/jpeg") return bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (contentType === "image/png") return bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value);
  return false;
};
const invoiceFileKey = (file: File) => `${file.name}:${file.size}:${file.lastModified}`;

const loadLogo = () => new Promise<HTMLImageElement>((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = reject; image.src = "/pss-logo.png"; });
const pdfAscii = (value: string) => new TextEncoder().encode(value);
const concatBytes = (chunks: Uint8Array[]) => { const result = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0)); let offset = 0; chunks.forEach((chunk) => { result.set(chunk, offset); offset += chunk.length; }); return result; };
const jpegBytes = (dataUrl: string) => { const base64 = dataUrl.split(",")[1]; const binary = atob(base64); const bytes = new Uint8Array(binary.length); for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index); return bytes; };
const pdfFromJpegs = (pages: { bytes: Uint8Array; width: number; height: number }[]) => {
  const objects: Uint8Array[] = []; const pageObjectIds: number[] = []; const imageObjectIds: number[] = []; const contentObjectIds: number[] = [];
  objects.push(pdfAscii("<< /Type /Catalog /Pages 2 0 R >>")); objects.push(pdfAscii(""));
  pages.forEach(() => { pageObjectIds.push(objects.length + 1); objects.push(pdfAscii("")); contentObjectIds.push(objects.length + 1); objects.push(pdfAscii("")); imageObjectIds.push(objects.length + 1); objects.push(pdfAscii("")); });
  const pageKids = pageObjectIds.map((id) => `${id} 0 R`).join(" "); objects[1] = pdfAscii(`<< /Type /Pages /Kids [${pageKids}] /Count ${pages.length} >>`);
  pages.forEach((page, index) => { const imageId = imageObjectIds[index]; const contentId = contentObjectIds[index]; const content = "q\n612 0 0 792 0 0 cm\n/Im0 Do\nQ\n"; objects[pageObjectIds[index] - 1] = pdfAscii(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`); objects[contentId - 1] = pdfAscii(`<< /Length ${content.length} >>\nstream\n${content}endstream`); objects[imageId - 1] = concatBytes([pdfAscii(`<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.bytes.length} >>\nstream\n`), page.bytes, pdfAscii("\nendstream")]); });
  const chunks = [pdfAscii("%PDF-1.4\n%\xFF\xFF\xFF\xFF\n")]; const offsets: number[] = [0]; let length = chunks[0].length; objects.forEach((object, index) => { offsets.push(length); const chunk = concatBytes([pdfAscii(`${index + 1} 0 obj\n`), object, pdfAscii("\nendobj\n")]); chunks.push(chunk); length += chunk.length; }); const xrefOffset = length; const xref = [pdfAscii(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`), ...offsets.slice(1).map((offset) => pdfAscii(`${String(offset).padStart(10, "0")} 00000 n \n`)), pdfAscii(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`)]; return concatBytes([...chunks, ...xref]);
};
const createChallanPdf = async (challans: ChallanData[]) => {
  const logo = await loadLogo(); const pages = challans.map((challan) => { const canvas = document.createElement("canvas"); canvas.width = 1275; canvas.height = 1650; const ctx = canvas.getContext("2d"); if (!ctx) throw new Error("Canvas unavailable"); const navy = "#172033"; const blue = "#2563eb"; const grey = "#64748b"; const line = "#d7dee8"; const senderCompany = challan.seller || challan.from || "Sender company"; const clientCompany = challan.buyer || challan.to || "Client company"; const text = (value: string, x: number, y: number, size = 22, color = navy, weight = "400") => { ctx.font = `${weight} ${size}px Arial`; ctx.fillStyle = color; ctx.fillText(value || "-", x, y); }; const wrap = (value: string, x: number, y: number, max: number, size = 20) => { const words = (value || "-").split(" "); let current = ""; words.forEach((word) => { const next = current ? `${current} ${word}` : word; if (ctx.measureText(next).width > max && current) { text(current, x, y, size); y += size + 8; current = word; } else current = next; }); text(current, x, y, size); }; ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.drawImage(logo, 60, 45, 250, 125); ctx.strokeStyle = line; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(60, 190); ctx.lineTo(1215, 190); ctx.stroke(); text("DELIVERY CHALLAN", 390, 135, 34, navy, "700"); text("Original for recipient", 930, 135, 16, grey, "400"); text("Challan no.", 790, 230, 17, grey, "700"); text(challan.number || "DC-UNASSIGNED", 965, 230, 20, navy, "700"); text("Date", 790, 265, 17, grey, "700"); text(challan.date || new Date().toISOString().slice(0, 10), 965, 265, 20, navy, "700"); ctx.fillStyle = "#f3f6fa"; ctx.fillRect(60, 315, 1155, 52); text("CONSIGNOR", 85, 348, 16, blue, "700"); text("CONSIGNEE", 655, 348, 16, blue, "700"); ctx.strokeStyle = line; ctx.strokeRect(60, 315, 1155, 205); ctx.beginPath(); ctx.moveTo(635, 315); ctx.lineTo(635, 520); ctx.stroke(); text(senderCompany, 85, 395, 22, navy, "700"); wrap(challan.from || "Address not provided", 85, 430, 490, 18); text(clientCompany, 655, 395, 22, navy, "700"); wrap(challan.to || "Address not provided", 655, 430, 490, 18); text("Shipment details", 60, 580, 22, navy, "700"); ctx.fillStyle = "#f3f6fa"; ctx.fillRect(60, 610, 1155, 48); text("Description", 85, 641, 16, grey, "700"); text("Payment", 640, 641, 16, grey, "700"); text("Value", 980, 641, 16, grey, "700"); ctx.strokeStyle = line; ctx.strokeRect(60, 610, 1155, 170); ctx.beginPath(); ctx.moveTo(625, 610); ctx.lineTo(625, 780); ctx.moveTo(950, 610); ctx.lineTo(950, 780); ctx.stroke(); text(challan.reason || "Shipment without invoice", 85, 710, 20, navy, "700"); text(challan.paymentMode || "Prepaid", 640, 710, 20, navy, "700"); text(challan.paymentMode === "COD" ? `COD ₹${challan.codAmount || "-"}` : `₹${challan.value || "-"}`, 980, 710, 20, navy, "700"); text("Transport note", 60, 850, 22, navy, "700"); ctx.fillStyle = "#f8fafc"; ctx.fillRect(60, 880, 1155, 100); wrap("This delivery challan is issued for the movement of goods and is not a tax invoice. The carrier may request supporting documentation at handover.", 85, 920, 1080, 18); text("Documentation", 60, 1050, 22, navy, "700"); text(challan.invoice ? `Invoice attached: ${challan.invoice}` : "No invoice supplied - Delivery Challan generated for transport", 85, 1090, 19, grey); text("Declaration", 60, 1190, 22, navy, "700"); wrap("I confirm that the information provided above is accurate and that the shipment is being tendered for lawful transport.", 85, 1230, 1080, 18); text("GENERATED DOCUMENT – UNSIGNED", 85, 1340, 16, blue, "700"); text("PSS Logistics document workflow", 85, 1368, 15, grey); ctx.strokeStyle = line; ctx.beginPath(); ctx.moveTo(85, 1440); ctx.lineTo(410, 1440); ctx.moveTo(865, 1440); ctx.lineTo(1190, 1440); ctx.stroke(); text(senderCompany, 85, 1475, 17, navy, "700"); text("Sender / consignor company", 85, 1502, 15, grey); text(clientCompany, 865, 1475, 17, navy, "700"); text("Client / consignee company", 865, 1502, 15, grey); ctx.globalAlpha = 0.12; ctx.drawImage(logo, 965, 1530, 190, 95); ctx.globalAlpha = 1; text("PSS Logistics · Direct to every direction", 60, 1630, 15, grey); return { bytes: jpegBytes(canvas.toDataURL("image/jpeg", 0.92)), width: canvas.width, height: canvas.height }; }); const pdf = pdfFromJpegs(pages); downloadBinary(challans.length > 1 ? "pss-delivery-challans.pdf" : `${challans[0]?.number || "delivery-challan"}.pdf`, pdf, "application/pdf"); };

const downloadBinary = (name: string, bytes: Uint8Array, type: string) => {
  const url = URL.createObjectURL(new Blob([bytes.buffer as ArrayBuffer], { type }));
  const link = document.createElement("a"); link.href = url; link.download = name; link.click(); URL.revokeObjectURL(url);
};

const crc32 = (bytes: Uint8Array) => {
  let crc = 0xffffffff;
  for (const byte of bytes) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0); }
  return (crc ^ 0xffffffff) >>> 0;
};
const zipStore = (files: { name: string; content: string }[]) => {
  const encoder = new TextEncoder(); const parts: Uint8Array[] = []; const central: Uint8Array[] = []; let offset = 0;
  const put16 = (view: DataView, at: number, value: number) => view.setUint16(at, value, true);
  const put32 = (view: DataView, at: number, value: number) => view.setUint32(at, value, true);
  files.forEach(({ name, content }) => { const nameBytes = encoder.encode(name); const data = encoder.encode(content); const local = new Uint8Array(30 + nameBytes.length + data.length); const view = new DataView(local.buffer); put32(view, 0, 0x04034b50); put16(view, 4, 20); put16(view, 6, 0); put16(view, 8, 0); put32(view, 14, crc32(data)); put32(view, 18, data.length); put32(view, 22, data.length); put16(view, 26, nameBytes.length); put16(view, 28, 0); local.set(nameBytes, 30); local.set(data, 30 + nameBytes.length); parts.push(local); const directory = new Uint8Array(46 + nameBytes.length); const directoryView = new DataView(directory.buffer); put32(directoryView, 0, 0x02014b50); put16(directoryView, 4, 20); put16(directoryView, 6, 20); put16(directoryView, 8, 0); put16(directoryView, 10, 0); put32(directoryView, 16, crc32(data)); put32(directoryView, 20, data.length); put32(directoryView, 24, data.length); put16(directoryView, 28, nameBytes.length); put16(directoryView, 30, 0); put16(directoryView, 32, 0); put16(directoryView, 34, 0); put16(directoryView, 36, 0); put32(directoryView, 38, 0); put32(directoryView, 42, offset); directory.set(nameBytes, 46); central.push(directory); offset += local.length; });
  const centralSize = central.reduce((sum, item) => sum + item.length, 0); const end = new Uint8Array(22); const endView = new DataView(end.buffer); put32(endView, 0, 0x06054b50); put16(endView, 8, files.length); put16(endView, 10, files.length); put32(endView, 12, centralSize); put32(endView, 16, offset); const all = new Uint8Array(offset + centralSize + 22); let cursor = 0; [...parts, ...central, end].forEach((part) => { all.set(part, cursor); cursor += part.length; }); return all;
};
const xmlEscape = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const downloadBulkTemplate = () => {
  const sample: string[] = [];
  const rowXml = (values: string[], row: number) => `<row r="${row}">${values.map((value, index) => `<c r="${columnName(index)}${row}" t="inlineStr"><is><t>${xmlEscape(value)}</t></is></c>`).join("")}</row>`;
  const workbook = zipStore([{ name: "[Content_Types].xml", content: `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>` }, { name: "_rels/.rels", content: `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` }, { name: "xl/workbook.xml", content: `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Shipments" sheetId="1" r:id="rId1"/></sheets></workbook>` }, { name: "xl/_rels/workbook.xml.rels", content: `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>` }, { name: "xl/worksheets/sheet1.xml", content: `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowXml(bulkHeaders, 1)}${rowXml(sample, 2)}</sheetData></worksheet>` }]);
  downloadBinary("pss-bulk-shipment-template.xlsx", workbook, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
};

const parseXlsx = async (file: File) => {
  const bytes = new Uint8Array(await file.arrayBuffer()); const decoder = new TextDecoder(); const entries: Record<string, string> = {}; let offset = 0;
  while (offset + 30 < bytes.length) { const view = new DataView(bytes.buffer, bytes.byteOffset + offset); if (view.getUint32(0, true) !== 0x04034b50) break; const method = view.getUint16(8, true); const compressedSize = view.getUint32(18, true); const nameLength = view.getUint16(26, true); const extraLength = view.getUint16(28, true); const name = decoder.decode(bytes.slice(offset + 30, offset + 30 + nameLength)); const data = bytes.slice(offset + 30 + nameLength + extraLength, offset + 30 + nameLength + extraLength + compressedSize); let content = data; if (method === 8) { const stream = new Blob([data.buffer as ArrayBuffer]).stream().pipeThrough(new DecompressionStream("deflate-raw")); content = new Uint8Array(await new Response(stream).arrayBuffer()); } entries[name] = decoder.decode(content); offset += 30 + nameLength + extraLength + compressedSize; }
  const sharedXml = new DOMParser().parseFromString(entries["xl/sharedStrings.xml"] || "", "application/xml"); const sharedStrings = [...sharedXml.getElementsByTagName("si")].map((item) => [...item.getElementsByTagName("t")].map((part) => part.textContent || "").join("")); const xml = new DOMParser().parseFromString(entries["xl/worksheets/sheet1.xml"] || "", "application/xml"); const rows = [...xml.getElementsByTagName("row")].map((row) => { const values: string[] = []; [...row.getElementsByTagName("c")].forEach((cell) => { const ref = cell.getAttribute("r") || "A1"; const column = ref.match(/[A-Z]+/)?.[0] || "A"; const index = [...column].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1; const raw = cell.getElementsByTagName("v")[0]?.textContent || cell.getElementsByTagName("t")[0]?.textContent || ""; values[index] = cell.getAttribute("t") === "s" ? sharedStrings[Number(raw)] || "" : raw; }); return values.map((value) => value || ""); }); return makeBulkRows(rows);
};

const update = <T extends object>(setter: React.Dispatch<React.SetStateAction<T>>, key: keyof T, value: string) =>
  setter((current) => ({ ...current, [key]: value }));

const normalizePhone = (value: string) => { let digits = value.replace(/\D/g, "").replace(/^0+/, ""); if (digits.startsWith("91") && digits.length > 10) digits = digits.slice(2); return digits.slice(0, 10); };
const validPhone = (value: string) => /^[6-9]\d{9}$/.test(value);
type ParsedPastedAddress = { name: string; phone: string; line: string; pincode: string };
const parsePastedAddress = (value: string): ParsedPastedAddress | null => {
  const raw = value.replace(/\s+/g, " ").trim();
  if (!raw) return null;
  const phoneMatch = raw.match(/(?:\+?91[\s-]?)?[6-9]\d{9}/);
  const phone = phoneMatch ? normalizePhone(phoneMatch[0]) : "";
  const pincodeMatch = raw.match(/(?:p(?:in|incode)|zip(?:\s*code)?)\s*[:#-]?\s*(\d{6})/i) ?? raw.match(/\b\d{6}\b/);
  const pincode = pincodeMatch?.[1] ?? pincodeMatch?.[0] ?? "";
  if (!phone && !pincode) return null;
  const prefix = phoneMatch ? raw.slice(0, phoneMatch.index).trim() : "";
  const name = prefix ? prefix.split(",")[0].trim() : "";
  const line = raw
    .replace(phoneMatch?.[0] ?? "", "")
    .replace(pincodeMatch?.[0] ?? "", "")
    .replace(pincode ? new RegExp(`\\b${pincode}\\b`, "g") : /$^/, "")
    .replace(name, "")
    .replace(/\s*,\s*,+/g, ",")
    .replace(/^\s*,|,\s*$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return { name, phone, line, pincode };
};

type PartyFieldsCompactProps = {
  title: string;
  tone: string;
  address: Address;
  setAddress: React.Dispatch<React.SetStateAction<Address>>;
  person: Contact;
  setPerson: React.Dispatch<React.SetStateAction<Contact>>;
  pinStatus: { state: PinStatus; message: string };
  onPincodeChange: (value: string) => void;
  onAddressPaste: (event: React.ClipboardEvent<HTMLInputElement>) => void;
  warehouses?: SavedPickup[];
  selectedWarehouseId?: string;
  onSelectWarehouse?: (id: string) => void;
  onSearchWarehouse?: (query: string) => void;
  warehouseSearchLoading?: boolean;
  onLoadMoreWarehouses?: () => void;
  warehousesHaveMore?: boolean;
  warehousesLoadingMore?: boolean;
};

function PartyFieldsCompact({ title, tone, address, setAddress, person, setPerson, pinStatus, onPincodeChange, onAddressPaste, warehouses, selectedWarehouseId, onSelectWarehouse, onSearchWarehouse, warehouseSearchLoading, onLoadMoreWarehouses, warehousesHaveMore, warehousesLoadingMore }: PartyFieldsCompactProps) {
  const phoneInvalid = person.phone.length > 0 && !validPhone(person.phone);
  const prefix = title.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const labelClass = "mb-1 block text-[10px] font-semibold uppercase tracking-wide text-muted-foreground";
  return <section className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-xs"><div className="flex items-center justify-between gap-3"><div className="flex items-center gap-2"><span className={`flex h-7 w-7 items-center justify-center rounded-lg ${tone}`}><UserRound className="h-3.5 w-3.5" /></span><h2 className="text-sm font-semibold">{title}</h2></div>{warehouses && onSelectWarehouse && <Dropdown label="Select warehouse" value={selectedWarehouseId ?? ""} options={warehouses.map((warehouse) => ({ value: warehouse.id, label: [clientSavedAddressName(warehouse.name), warehouse.providerName, warehouse.providerStatus === "active" && warehouse.providerReference && warehouse.providerName ? "Ready" : "Needs verification"].filter(Boolean).join(" · ") }))} onChange={onSelectWarehouse} searchable onSearchChange={onSearchWarehouse} searchLoading={warehouseSearchLoading} onLoadMore={onLoadMoreWarehouses} hasMore={warehousesHaveMore} loadingMore={warehousesLoadingMore} searchPlaceholder="Search warehouse, city, or PIN…" className="w-52" />}</div><div><label htmlFor={`${prefix}-name`} className={labelClass}>{title} name</label><input id={`${prefix}-name`} required className={field} placeholder={`${title} name`} value={person.name} onChange={(event) => update(setPerson, "name", event.target.value)} /></div><div className="grid grid-cols-2 gap-2"><div><label htmlFor={`${prefix}-phone`} className={labelClass}>Phone</label><input id={`${prefix}-phone`} required type="tel" inputMode="numeric" maxLength={10} aria-invalid={phoneInvalid} className={`${field} ${phoneInvalid ? "border-destructive focus:border-destructive focus:ring-destructive/10" : ""}`} placeholder="10-digit mobile number" value={person.phone} onChange={(event) => update(setPerson, "phone", normalizePhone(event.target.value))} onBlur={(event) => update(setPerson, "phone", normalizePhone(event.target.value))} />{phoneInvalid && <p className="mt-1 text-[11px] text-destructive">Use a valid 10-digit mobile number.</p>}</div><div><label htmlFor={`${prefix}-email`} className={labelClass}>Email (optional)</label><input id={`${prefix}-email`} type="email" className={field} placeholder="Email address" value={person.email} onChange={(event) => update(setPerson, "email", event.target.value.trim())} /></div></div><div><label htmlFor={`${prefix}-address`} className={labelClass}>Address</label><input id={`${prefix}-address`} required className={field} placeholder="Full pickup/delivery address" value={address.line} onChange={(event) => update(setAddress, "line", event.target.value)} onPaste={onAddressPaste} /></div><div className="grid grid-cols-2 gap-2"><div><label htmlFor={`${prefix}-city`} className={labelClass}>City</label><input id={`${prefix}-city`} required className={field} placeholder="City" value={address.city} onChange={(event) => update(setAddress, "city", event.target.value)} /></div><div><label htmlFor={`${prefix}-state`} className={labelClass}>State</label><input id={`${prefix}-state`} required className={field} placeholder="State" value={address.state} onChange={(event) => update(setAddress, "state", event.target.value)} /></div></div><div className="grid grid-cols-2 gap-2"><div><label htmlFor={`${prefix}-pincode`} className={labelClass}>PIN code</label><input id={`${prefix}-pincode`} required inputMode="numeric" maxLength={6} className={field} placeholder="6-digit PIN code" value={address.pincode} onChange={(event) => onPincodeChange(event.target.value)} />{pinStatus.state === "loading" && <p className="mt-1 text-[11px] text-muted-foreground">Finding city and state…</p>}{pinStatus.state === "success" && <p className="mt-1 text-[11px] text-emerald-600">{pinStatus.message}</p>}{pinStatus.state === "error" && <p className="mt-1 text-[11px] text-destructive">{pinStatus.message}</p>}</div><div><label htmlFor={`${prefix}-country`} className={labelClass}>Country</label><input id={`${prefix}-country`} required className={field} placeholder="Country" value={address.country} onChange={(event) => update(setAddress, "country", event.target.value)} /></div></div></section>;
}

function BulkPincodeField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const { location, lookupState } = usePincodeLocation(value);
  return <div><label className="sr-only" htmlFor={`bulk-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}>{label}</label><input id={`bulk-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`} aria-label={label} className={field} placeholder={label} inputMode="numeric" maxLength={6} value={value} onChange={(event) => onChange(event.target.value.replace(/\D/g, "").slice(0, 6))} /><PincodeLocationHint location={location} lookupState={lookupState} /></div>;
}

export default function ShipmentBooking() {
  const [actor, setActor] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let current = true, eventSeen = false;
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
  if (actor === undefined) return <p role="status" className="p-4 text-sm text-muted-foreground">Loading shipment booking…</p>;
  if (!actor) return <p role="alert" className="p-4 text-sm text-destructive">Sign in again before booking a shipment.</p>;
  return <ShipmentBookingWorkspace key={actor} actor={actor} />;
}

function ShipmentBookingWorkspace({ actor }: { actor: string }) {
  const workspaceActive = useRef(true);
  useEffect(() => { workspaceActive.current = true; return () => { workspaceActive.current = false; }; }, []);
  const pssApi = useCallback(async <T,>(path: string, init: RequestInit = {}): Promise<T> => {
    if (!workspaceActive.current) throw new Error("Your account changed. Reopen booking before continuing.");
    const result = await requestPssApi<T>(path, { ...init, expectedUserId: actor });
    if (!workspaceActive.current) throw new Error("Your account changed. Reopen booking before continuing.");
    return result;
  }, [actor]);
  const [kycStatus, setKycStatus] = useState<ClientVerificationStatus | null>(null);
  const [pickup, setPickup] = useState<Address>(emptyAddress);
  const [delivery, setDelivery] = useState<Address>(emptyAddress);
  const [pickupPerson, setPickupPerson] = useState<Contact>(emptyContact);
  const [deliveryPerson, setDeliveryPerson] = useState<Contact>(emptyContact);
  const [shipmentDetails, setShipmentDetails] = useState<ShipmentDetails>({ description: "", weight: "", pieces: "", value: "" });
  const [boxDimensions, setBoxDimensions] = useState<BoxDimension[]>([{ length: "", width: "", height: "", boxCount: "" }]);
  const [ewayBill, setEwayBill] = useState<File | null>(null);
  const [ewayBillNumber, setEwayBillNumber] = useState("");
  const [pickupPinStatus, setPickupPinStatus] = useState<{ state: PinStatus; message: string }>({ state: "idle", message: "" });
  const [deliveryPinStatus, setDeliveryPinStatus] = useState<{ state: PinStatus; message: string }>({ state: "idle", message: "" });
  const [invoices, setInvoices] = useState<File[]>([]);
  const [preparedInvoices, setPreparedInvoices] = useState<PreparedInvoice[]>([]);
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [orderId, setOrderId] = useState("");
  const [dcOpen, setDcOpen] = useState(false);
  const [savedPickups, setSavedPickups] = useState<SavedPickup[]>([]);
  const [warehousesLoading, setWarehousesLoading] = useState(true);
  const [selectedSavedPickupId, setSelectedSavedPickupId] = useState("");
  const [, setSavedName] = useState("");
  const [, setIsRenamingSaved] = useState(false);
  // Legacy saved-consignee state is retained only for rollback compatibility.
  // The rendered booking form never reads or writes this state; consignee data
  // is entered directly while the consignor comes exclusively from warehouses.
  const [selectedSavedConsigneeId, setSelectedSavedConsigneeId] = useState("");
  const pickupSelectionChanged = useRef(false);
  const [pickupWarehouseSnapshot, setPickupWarehouseSnapshot] = useState<SavedPickup | null>(null);
  const [deliveryWarehouseSnapshot, setDeliveryWarehouseSnapshot] = useState<SavedPickup | null>(null);
  const warehouseOptions = useMemo(() => {
    const pinned = [pickupWarehouseSnapshot, deliveryWarehouseSnapshot].filter((warehouse): warehouse is SavedPickup =>
      warehouse !== null && (warehouse.id === selectedSavedPickupId || warehouse.id === selectedSavedConsigneeId));
    const byId = new Map(savedPickups.map((warehouse) => [warehouse.id, warehouse]));
    for (const warehouse of pinned) if (!byId.has(warehouse.id)) byId.set(warehouse.id, warehouse);
    return [...byId.values()];
  }, [savedPickups, pickupWarehouseSnapshot, deliveryWarehouseSnapshot, selectedSavedPickupId, selectedSavedConsigneeId]);
  const [, setSavedConsigneeName] = useState("");
  const [, setIsRenamingConsignee] = useState(false);
  const [savedAddressesError, setSavedAddressesError] = useState("");
  const [savedPickupSearchLoading, setSavedPickupSearchLoading] = useState(false);
  const [savedAddressHasMore, setSavedAddressHasMore] = useState(false);
  const [savedAddressLoadingMore, setSavedAddressLoadingMore] = useState(false);
  const [notice, setNotice] = useState("");
  const [invoicePromptOpen, setInvoicePromptOpen] = useState(false);
  const [toast, setToast] = useState<{ message: string; tone: ConfirmationToastTone } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<"consignor" | "consignee" | null>(null);
  const [dc, setDc] = useState({ number: "", date: "", seller: "", buyer: "", value: "", reason: "" });
  const [showReview, setShowReview] = useState(false);
  const [selectedCourier, setSelectedCourier] = useState<string | null>(null);
  const [singleAttemptId, setSingleAttemptId] = useState("");
  const [singleSubmitting, setSingleSubmitting] = useState(false);
  const [singleProviderPending, setSingleProviderPending] = useState(false);
  const [bookingPhase, setBookingPhase] = useState<"idle" | "checking_warehouse" | "validating" | "saving_documents" | "submitting">("idle");
  const [warehouseCheckNotice, setWarehouseCheckNotice] = useState("");
  const warehouseCheckInFlight = useRef<AbortController | null>(null);
  const singleSubmitInFlight = useRef(false);
  const [providerHealth, setProviderHealth] = useState<Record<string, { health?: string; last_error_code?: string | null }>>({});
  const [courierCapabilities, setCourierCapabilities] = useState<Record<string, { available_for_client?: boolean; booking_enabled?: boolean; tracking_enabled?: boolean; label_enabled?: boolean; rate_enabled?: boolean; display_name?: string }>>({});
  const [accountPolicies, setAccountPolicies] = useState<Array<{ id: string; provider: string; account_name: string; enabled?: boolean; confidence_score?: number; priority?: number }>>([]);
  const enabledCouriers = useMemo(() => accountPolicies.filter((account) => account.provider.toLowerCase() === "delhivery" && account.enabled !== false && isActiveDelhiveryB2BAccount(account.account_name) && courierCapabilities.delhivery?.available_for_client === true && courierCapabilities.delhivery.booking_enabled !== false).map((account) => ({ ...allCouriers[0], id: account.id, accountId: account.id, name: courierCapabilities.delhivery?.display_name ?? canonicalDelhiveryB2BAccountName(account.account_name), accountName: "", accountCode: "other", confidence: Number(account.confidence_score ?? 0), service: "PSS rate card applied at booking", health: providerHealth.delhivery?.health ?? "unknown", lastError: "" })), [accountPolicies, courierCapabilities, providerHealth.delhivery?.health]);
  const couriers = enabledCouriers;
  const [singleCompleted, setSingleCompleted] = useState(false);
  const [bookingNotice, setBookingNotice] = useState("");
  const [bookingDiagnostic, setBookingDiagnostic] = useState<{ technicalMessage: string; requestId?: string } | null>(null);
  const [bookingAmount, setBookingAmount] = useState<number | null>(null);
  const [reviewQuote, setReviewQuote] = useState<PssQuote | null>(null);
  const [reviewQuoteLoading, setReviewQuoteLoading] = useState(false);
  const [reviewQuoteError, setReviewQuoteError] = useState("");
  const [courierQuotes, setCourierQuotes] = useState<Record<string, PssQuote>>({});
  const [courierQuoteErrors, setCourierQuoteErrors] = useState<Record<string, string>>({});
  const [paymentMode, setPaymentMode] = useState<PaymentMode>("Prepaid");
  const [riskType, setRiskType] = useState<RiskType>("owner");
  const [appointmentDelivery, setAppointmentDelivery] = useState(false);
  const [deliveryService, setDeliveryService] = useState("");
  const [codAmount, setCodAmount] = useState("");
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkRows, setBulkRows] = useState<BulkShipment[]>([]);
  const [showBulkReview, setShowBulkReview] = useState(false);
  const [bulkCompleted, setBulkCompleted] = useState(false);
  const [bulkAssignCourier, setBulkAssignCourier] = useState("");
  const [bulkCourierMenuOpen, setBulkCourierMenuOpen] = useState(false);
  const [bulkRowCourierMenuOpen, setBulkRowCourierMenuOpen] = useState<string | null>(null);
  const [editingBulkRow, setEditingBulkRow] = useState<string | null>(null);
  const [bulkFile, setBulkFile] = useState<File | null>(null);
  const fileValidationVersion = useRef(0);
  const [validatingBulkFile, setValidatingBulkFile] = useState(false);
  const [bulkNotice, setBulkNotice] = useState("");
  const [bulkBatchId, setBulkBatchId] = useState("");
  const [bulkFileHash, setBulkFileHash] = useState("");
  const attemptedBulkFiles = useRef(new Set<string>());
  const [bulkOutcomes, setBulkOutcomes] = useState<BulkBookingOutcome[]>([]);
  const bulkRun = useRef(false);
  const bulkInvoiceVersion = useRef(new Map<string, number>());
  const [bulkSubmitting, setBulkSubmitting] = useState(false);
  const [bulkQuotes, setBulkQuotes] = useState<Record<string, PssQuote | null>>({});
  const [bulkQuoteLoading, setBulkQuoteLoading] = useState(false);
  const [bulkQuoteRevision, setBulkQuoteRevision] = useState("");
  const [bulkQuoteErrors, setBulkQuoteErrors] = useState<Record<string, string>>({});
  const bulkRevision = JSON.stringify([couriers.map(c => c.id), bulkRows.filter(row => !row.errors.length).map(row => [row.id, row.courier, row.weight, row.pieces, row.dimensions, row.shipmentValue, row.originPincode, row.destinationPincode, row.originCity, row.originState, row.destinationCity, row.destinationState, row.paymentMode, row.codAmount])]);
  const bulkQuoteFor = (row: BulkShipment) => bulkQuoteRevision === bulkRevision && bulkQuotes[row.id]?.provider_account_id === row.courier ? bulkQuotes[row.id] : null;
  const bulkQuoteError = (row: BulkShipment) => bulkQuoteRevision === bulkRevision ? bulkQuoteErrors[row.id] : "";
  const bulkReady = (row: BulkShipment) => Boolean(couriers.some(c => c.id === row.courier) && isAllowedDocument(row.invoice ?? undefined) && row.invoiceNumber.trim() && row.invoiceNumber.trim().length <= 25 && bulkQuoteFor(row)?.quote_id);

  const bulkFileRef = useRef<HTMLInputElement>(null);
  const pinRequestRef = useRef({ pickup: 0, delivery: 0 });
  const pinAbortRef = useRef<{ pickup?: AbortController; delivery?: AbortController }>({});
  const savedAddressSearchTimer = useRef<number | undefined>(undefined);
  const savedAddressSearchSequence = useRef(0);
  const savedAddressPaging = useRef({ query: "", offset: 0 });
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => {
    warehouseCheckInFlight.current?.abort();
    pinAbortRef.current.pickup?.abort();
    pinAbortRef.current.delivery?.abort();
    if (savedAddressSearchTimer.current) window.clearTimeout(savedAddressSearchTimer.current);
  }, []);

  const loadWarehouses = useCallback(async (signal?: AbortSignal) => {
    setWarehousesLoading(true);
    setSavedAddressesError("");
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        if (signal?.aborted) return;
        const warehouseResult = await pssApi<{ data: Array<Record<string, string>>; pagination?: { has_more?: boolean } }>("/v1/warehouses?limit=50&offset=0", { cache: "no-store", signal });
        if (signal?.aborted) return;
        setWarehousesLoading(false);
        const rows = warehouseResult.data ?? [];
        setSavedPickups(delhiveryWarehouses(rows.map(savedAddressRecord)));
        savedAddressPaging.current = { query: "", offset: rows.length };
        setSavedAddressHasMore(warehouseResult.pagination?.has_more === true);
        setSavedAddressesError("");
        return;
      } catch (error) {
        if (signal?.aborted) return;
        lastError = error;
        if (attempt < 2) await new Promise((resolve) => window.setTimeout(resolve, 350 * (attempt + 1)));
      }
    }
    setWarehousesLoading(false);
    const message = `Warehouses are unavailable: ${getPssErrorDetails(lastError, "temporarily unavailable").message}`;
    setSavedAddressesError(message);
    setNotice(message);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => { void loadWarehouses(controller.signal); }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [loadWarehouses]);

  useEffect(() => {
    const requestedId = new URLSearchParams(window.location.search).get("pickup_location_id");
    if (!requestedId) return;
    const controller = new AbortController();
    void readExactWarehouse(pssApi, requestedId, controller.signal).then((row) => {
      if (controller.signal.aborted) return;
      if (!row) { setNotice("This pickup warehouse is no longer available."); return; }
      const saved = savedAddressRecord(row);
      // A late deep-link read must not overwrite an address the user chose.
      if (pickupSelectionChanged.current) return;
      setPickupWarehouseSnapshot(saved);
      setSelectedSavedPickupId(saved.id);
      setSavedName(saved.name);
      setPickup(saved.address);
      setPickupPerson(saved.contact);
    }).catch(() => {
      if (!controller.signal.aborted && !pickupSelectionChanged.current) setNotice("The selected pickup warehouse could not be loaded. Select one from Warehouses.");
    });
    return () => controller.abort();
  }, []);

  const searchSavedAddresses = useCallback((query: string) => {
    const normalized = query.trim();
    const sequence = ++savedAddressSearchSequence.current;
    if (savedAddressSearchTimer.current) window.clearTimeout(savedAddressSearchTimer.current);
    setSavedPickupSearchLoading(true);
    savedAddressSearchTimer.current = window.setTimeout(() => {
      void pssApi<{ data: Array<Record<string, string>>; pagination?: { has_more?: boolean } }>(`/v1/warehouses?limit=50&offset=0&search=${encodeURIComponent(normalized)}`, { cache: "no-store" }).then((result) => {
        if (sequence !== savedAddressSearchSequence.current) return;
        const rows = result.data ?? [];
        const mapped = rows.map(savedAddressRecord);
        savedAddressPaging.current = { query: normalized, offset: rows.length };
        setSavedAddressHasMore(result.pagination?.has_more === true);
        setSavedPickups(delhiveryWarehouses(mapped));
        setSavedAddressesError("");
      }).catch((error) => {
        if (sequence !== savedAddressSearchSequence.current) return;
        setSavedAddressesError(`Warehouse search failed: ${getPssErrorDetails(error, "temporarily unavailable").message}`);
      }).finally(() => {
        if (sequence === savedAddressSearchSequence.current) setSavedPickupSearchLoading(false);
      });
    }, 250);
  }, []);

  const loadMoreSavedAddresses = useCallback(() => {
    if (savedAddressLoadingMore || !savedAddressHasMore) return;
    const sequence = savedAddressSearchSequence.current;
    const { query, offset } = savedAddressPaging.current;
    setSavedAddressLoadingMore(true);
    void pssApi<{ data: Array<Record<string, string>>; pagination?: { has_more?: boolean } }>(`/v1/warehouses?limit=50&offset=${offset}&search=${encodeURIComponent(query)}`, { cache: "no-store" }).then((result) => {
      if (sequence !== savedAddressSearchSequence.current) return;
      const rows = result.data ?? [];
      savedAddressPaging.current = { query, offset: offset + rows.length };
      setSavedAddressHasMore(result.pagination?.has_more === true);
      const append = rows.map(savedAddressRecord);
      setSavedPickups((current) => delhiveryWarehouses([...current, ...append]));
      setSavedAddressesError("");
    }).catch((error) => {
      setSavedAddressesError(`Warehouse pagination failed: ${getPssErrorDetails(error, "temporarily unavailable").message}`);
    }).finally(() => setSavedAddressLoadingMore(false));
  }, [savedAddressHasMore, savedAddressLoadingMore]);


  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (cancelled) return;
      const userId = actor;
      const cached = readClientVerificationCache(userId);
      if (cached && !cancelled) setKycStatus(cached.value);
      if (cached?.fresh) return;
      try {
        const response = await pssApi<{ data: ClientVerificationStatus }>("/v1/kyc-status", { cache: "no-store" });
        if (userId) writeClientVerificationCache(userId, response.data);
        if (!cancelled) setKycStatus(response.data);
      } catch {
        // A stale status can keep the form usable during a transient outage;
        // without a prior result, fail closed as before.
        if (!cancelled && !cached) setKycStatus({ approved: false, status: "unavailable", missing_fields: ["verification status"] });
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // A reviewed warehouse ID must not remain attached to independently edited
  // consignor fields. The user must explicitly select a warehouse again.
  useEffect(() => {
    if (!selectedSavedPickupId) return;
    const saved = warehouseOptions.find((item) => item.id === selectedSavedPickupId);
    if (!saved) return;
    const sameAddress = saved.address.line === pickup.line
      && saved.address.city === pickup.city
      && saved.address.state === pickup.state
      && saved.address.pincode === pickup.pincode
      && saved.address.country === pickup.country;
    const sameContact = saved.contact.name === pickupPerson.name && saved.contact.phone === pickupPerson.phone;
    if (!sameAddress || !sameContact) {
      queueMicrotask(() => {
        setSelectedSavedPickupId("");
        setSavedName("");
        setIsRenamingSaved(false);
      });
    }
  }, [pickup, pickupPerson, warehouseOptions, selectedSavedPickupId]);

  useEffect(() => {
    if (!selectedSavedConsigneeId) return;
    const saved = warehouseOptions.find((item) => item.id === selectedSavedConsigneeId);
    if (!saved) return;
    const sameAddress = saved.address.line === delivery.line
      && saved.address.city === delivery.city
      && saved.address.state === delivery.state
      && saved.address.pincode === delivery.pincode
      && saved.address.country === delivery.country;
    const sameContact = saved.contact.name === deliveryPerson.name && saved.contact.phone === deliveryPerson.phone;
    if (!sameAddress || !sameContact) queueMicrotask(() => setSelectedSavedConsigneeId(""));
  }, [delivery, deliveryPerson, warehouseOptions, selectedSavedConsigneeId]);

  useEffect(() => {
    void pssApi<{ data: Record<string, { available_for_client?: boolean; booking_enabled?: boolean; tracking_enabled?: boolean; label_enabled?: boolean; rate_enabled?: boolean; display_name?: string; health?: string; last_error_code?: string | null }> }>("/v1/client-courier-capabilities")
      .then((result) => {
        setCourierCapabilities(result.data ?? {});
        setProviderHealth(
          Object.fromEntries(
            Object.entries(result.data).map(([key, value]) => [
              key,
              { health: value.health, last_error_code: value.last_error_code },
            ]),
          ),
        );
      })
      .catch((error) => {
        const details = getPssErrorDetails(error, "Courier capability status could not be loaded.");
        setBookingNotice(`Provider capability status is unavailable. ${details.message}`);
        setBookingDiagnostic({ technicalMessage: details.technicalMessage, requestId: details.requestId });
      });
  }, []);

  useEffect(() => {
    void pssApi<{ data: Array<{ id: string; provider: string; account_name: string; enabled?: boolean; confidence_score?: number; priority?: number }> }>("/v1/provider-account-policies")
      .then((result) => setAccountPolicies(result.data ?? []))
      .catch((error) => {
        const details = getPssErrorDetails(error, "Courier account configuration could not be loaded.");
        setBookingNotice(`Courier account configuration could not be loaded: ${details.message}`);
        setBookingDiagnostic({ technicalMessage: details.technicalMessage, requestId: details.requestId });
      });
  }, []);

  useEffect(() => {
    if (!showReview) {
      const resetTimer = window.setTimeout(() => {
        setReviewQuote(null);
        setReviewQuoteError("");
        setCourierQuotes({});
        setCourierQuoteErrors({});
      }, 0);
      return () => window.clearTimeout(resetTimer);
    }
    const courier = couriers.find((item) => item.id === selectedCourier);
    if (!courier) {
      const resetTimer = window.setTimeout(() => {
        setReviewQuote(null);
        setReviewQuoteError("No active Delhivery B2B account is assigned to this client.");
        setReviewQuoteLoading(false);
      }, 0);
      return () => window.clearTimeout(resetTimer);
    }
    const dimensions = boxDimensions.map((item) => ({ length: Number(item.length), width: Number(item.width), height: Number(item.height), quantity: Number(item.boxCount) || 1 }));
    const volumetricWeight = dimensions.reduce((sum, item) => sum + (item.length * item.width * item.height * item.quantity) / 5000, 0);
    let cancelled = false;
    const preparationTimer = window.setTimeout(() => {
      setReviewQuoteLoading(true);
      setReviewQuoteError("");
    }, 0);
    void pssApi<{ data: PssQuote }>("/v1/pricing/quotes", {
      method: "POST",
      body: JSON.stringify({
        provider_account_id: courier?.accountId || undefined,
        account_code: courier?.accountCode || "other",
        actual_weight_kg: Number(shipmentDetails.weight) || 1,
         dimensions,
        volumetric_weight_kg: volumetricWeight,
        invoice_value: Number(shipmentDetails.value) || 0,
        warehouse_id: selectedSavedPickupId || undefined,
        origin_pincode: pickup.pincode,
        destination_pincode: delivery.pincode,
        origin_city: pickup.city,
        origin_state: pickup.state,
        destination_city: delivery.city,
        destination_state: delivery.state,
        payment_mode: paymentMode.toLowerCase(),
        appointment_delivery: appointmentDelivery,
        csd_army_mall: Boolean(deliveryService),
        delivery_service: deliveryService || undefined,
        cod_amount: paymentMode === "COD" ? Number(codAmount) || 0 : 0,
        risk_type: riskType,
      }),
    }).then((result) => {
      if (!cancelled) setReviewQuote(result.data);
    }).catch((error) => {
      if (!cancelled) {
        const details = getPssErrorDetails(error, "The PSS charge could not be calculated.");
        setReviewQuote(null);
        setReviewQuoteError(details.message);
      }
    }).finally(() => {
      if (!cancelled) setReviewQuoteLoading(false);
    });
    return () => { cancelled = true; window.clearTimeout(preparationTimer); };
  }, [showReview, selectedCourier, accountPolicies, couriers, selectedSavedPickupId, pickup.pincode, pickup.city, pickup.state, delivery.pincode, delivery.city, delivery.state, shipmentDetails.weight, shipmentDetails.value, boxDimensions, riskType, paymentMode, codAmount, appointmentDelivery, deliveryService]);

  useEffect(() => {
    if (!showReview || !couriers.length) return;
    const dimensions = boxDimensions.map((item) => ({ length: Number(item.length), width: Number(item.width), height: Number(item.height), quantity: Number(item.boxCount) || 1 }));
    const volumetricWeight = dimensions.reduce((sum, item) => sum + (item.length * item.width * item.height * item.quantity) / 5000, 0);
    let cancelled = false;
    const quoteCouriers = couriers.filter((courier) => courier.id !== selectedCourier || !reviewQuote);
    const selectedQuote = selectedCourier && reviewQuote ? { [selectedCourier]: reviewQuote } : {};
    void Promise.allSettled(quoteCouriers.map(async (courier) => {
      const result = await pssApi<{ data: PssQuote }>("/v1/pricing/quotes", {
        method: "POST",
        body: JSON.stringify({
          provider_account_id: courier.accountId || undefined,
          account_code: courier.accountCode || "other",
          actual_weight_kg: Number(shipmentDetails.weight) || 1,
           dimensions,
          volumetric_weight_kg: volumetricWeight,
          invoice_value: Number(shipmentDetails.value) || 0,
          warehouse_id: selectedSavedPickupId || undefined,
          origin_pincode: pickup.pincode,
          destination_pincode: delivery.pincode,
          provider: "delhivery",
          provider_managed: true,
          pieces: Number(shipmentDetails.pieces) || 1,
          payment_mode: paymentMode.toLowerCase(),
        appointment_delivery: appointmentDelivery,
        csd_army_mall: Boolean(deliveryService),
        delivery_service: deliveryService || undefined,
          cod_amount: paymentMode === "COD" ? Number(codAmount) || 0 : 0,
          risk_type: riskType,
        }),
      });
      return [courier.id, result.data] as const;
    })).then((results) => {
      if (cancelled) return;
       const next: Record<string, PssQuote> = {};
       const errors: Record<string, string> = {};
       results.forEach((result, index) => {
          const courier = quoteCouriers[index];
         if (result.status === "fulfilled") next[result.value[0]] = result.value[1];
         else if (courier) errors[courier.id] = getPssErrorDetails(result.reason, "PSS rate unavailable for this courier.").message;
       });
       setCourierQuotes({ ...selectedQuote, ...next });
       setCourierQuoteErrors(errors);
    });
    return () => { cancelled = true; };
  }, [showReview, accountPolicies, providerHealth, couriers, selectedCourier, reviewQuote, selectedSavedPickupId, pickup.pincode, delivery.pincode, shipmentDetails.weight, shipmentDetails.value, shipmentDetails.pieces, boxDimensions, riskType, paymentMode, codAmount, appointmentDelivery, deliveryService]);

  useEffect(() => {}, []);
  useEffect(() => {
    if (!showBulkReview || !bulkRows.length) {
      const resetTimer = window.setTimeout(() => {
        setBulkQuotes({});
        setBulkQuoteRevision("");
        setBulkQuoteErrors({});
        setBulkQuoteLoading(false);
      }, 0);
      return () => window.clearTimeout(resetTimer);
    }
    const rows = bulkRows.filter((row) => !row.errors.length && couriers.some(c => c.id === row.courier));
    if (!rows.length) {
      const resetTimer = window.setTimeout(() => {
        setBulkQuotes({});
        setBulkQuoteRevision("");
        setBulkQuoteErrors({});
        setBulkQuoteLoading(false);
      }, 0);
      return () => window.clearTimeout(resetTimer);
    }
    let cancelled = false;
    const loadingTimer = window.setTimeout(() => setBulkQuoteLoading(true), 0);
    const quoteRows = async () => {
      const results = await runBulkBookingRows(rows, async (row) => {
        const courier = couriers.find((item) => item.id === row.courier);
        if (!courier) return [row.id, null, "Select an assigned courier."] as const;
        try {
          const result = await pssApi<{ data: PssQuote }>("/v1/pricing/quotes", {
            method: "POST",
            body: JSON.stringify({
              provider_account_id: courier?.accountId || undefined,
              account_code: courier?.accountCode || "other",
              actual_weight_kg: Number(row.weight) || 1,
              ...bulkPackageFields(row),
              ...bulkCommercialFields(row),
              invoice_value: Number(row.shipmentValue) || 0,
              origin_pincode: row.originPincode,
              destination_pincode: row.destinationPincode,
              origin_city: row.originCity,
              origin_state: row.originState,
              destination_city: row.destinationCity,
              destination_state: row.destinationState,
            }),
          });
          if (result.data?.provider_account_id !== courier.id) return [row.id, null, "This quote did not match the selected courier. Reselect the courier or contact PSS support."] as const;
          if (!result.data?.quote_id?.trim() || !Number.isFinite(result.data.total) || result.data.total < 0) return [row.id, null, "A confirmed PSS price was unavailable. Reselect the courier and try again."] as const;
          return [row.id, result.data, ""] as const;
        } catch {
          return [row.id, null, "The PSS price could not be confirmed. Reselect the courier or contact PSS support."] as const;
        }
      });
      if (!cancelled && workspaceActive.current) { setBulkQuotes(Object.fromEntries(results.map(([id, quote]) => [id, quote]))); setBulkQuoteErrors(Object.fromEntries(results.map(([id, , message]) => [id, message]))); setBulkQuoteRevision(bulkRevision); }
    };
    void quoteRows().finally(() => {
      window.clearTimeout(loadingTimer);
      if (!cancelled) setBulkQuoteLoading(false);
    });
    return () => { cancelled = true; window.clearTimeout(loadingTimer); };
  }, [showBulkReview, bulkRevision]);

  useEffect(() => {
    const menu = document.querySelector('[role="listbox"]');
    const clippingParent = menu?.parentElement?.closest(".overflow-hidden") as HTMLElement | null;
    const activeRow = menu?.parentElement?.parentElement as HTMLElement | null;
    if (!clippingParent) return;
    const previousOverflow = clippingParent.style.overflow;
    const previousRowZIndex = activeRow?.style.zIndex || "";
    clippingParent.style.overflow = "visible";
    if (activeRow) activeRow.style.zIndex = "50";
    return () => { clippingParent.style.overflow = previousOverflow; if (activeRow) activeRow.style.zIndex = previousRowZIndex; };
  }, [bulkRowCourierMenuOpen]);

  // Destination locations are warehouses too. The old separate-consignee
  // /v1/addresses implementation is intentionally disabled so a booking can
  // never save a destination record that the warehouse picker cannot read.
  const reuseSavedPickup = (id: string) => { pickupSelectionChanged.current = true; const saved = warehouseOptions.find((item) => item.id === id); if (!saved) return; setPickupWarehouseSnapshot(saved); setSelectedSavedPickupId(id); setSavedName(saved.name); setPickup(saved.address); setPickupPerson(saved.contact); setPickupPinStatus({ state: "idle", message: "" }); if (saved.address.pincode && (!saved.address.city || !saved.address.state)) void lookupPincode("pickup", saved.address.pincode); setBookingNotice(""); setBookingDiagnostic(null); };
  const reuseSavedConsignee = (id: string) => { const saved = warehouseOptions.find((item) => item.id === id); if (!saved) return; setDeliveryWarehouseSnapshot(saved); setSelectedSavedConsigneeId(id); setDelivery(saved.address); setDeliveryPerson(saved.contact); setDeliveryPinStatus({ state: "idle", message: "" }); };
  const confirmDelete = () => {
    if (pendingDelete === "consignor" && selectedSavedPickupId) { void pssApi(`/v1/warehouses/${selectedSavedPickupId}`, { method: "DELETE", headers: { "Idempotency-Key": crypto.randomUUID() } }).then(() => { setSavedPickups((current) => current.filter((saved) => saved.id !== selectedSavedPickupId)); setSelectedSavedPickupId(""); setSavedName(""); setIsRenamingSaved(false); setToast({ message: "Saved consignor address deleted", tone: "success" }); }).catch((error) => { const details = getPssErrorDetails(error, "The saved consignor address could not be deleted."); setToast({ message: `Saved consignor address could not be deleted: ${details.message}`, tone: "error" }); }); }
    if (pendingDelete === "consignee" && selectedSavedConsigneeId) { void pssApi(`/v1/warehouses/${selectedSavedConsigneeId}`, { method: "DELETE", headers: { "Idempotency-Key": crypto.randomUUID() } }).then(() => { setSavedPickups((current) => current.filter((saved) => saved.id !== selectedSavedConsigneeId)); setSelectedSavedConsigneeId(""); setSavedConsigneeName(""); setIsRenamingConsignee(false); setToast({ message: "Saved delivery warehouse deleted", tone: "success" }); }).catch((error) => { const details = getPssErrorDetails(error, "The saved delivery warehouse could not be deleted."); setToast({ message: `Saved delivery warehouse could not be deleted: ${details.message}`, tone: "error" }); }); }
    setPendingDelete(null);
  };

  const lookupPincode = useCallback(async (kind: "pickup" | "delivery", rawValue: string) => {
    const value = rawValue.replace(/\D/g, "").slice(0, 6);
    const setAddress = kind === "pickup" ? setPickup : setDelivery;
    const setStatus = kind === "pickup" ? setPickupPinStatus : setDeliveryPinStatus;
    const requestId = ++pinRequestRef.current[kind];
    pinAbortRef.current[kind]?.abort();
    const controller = new AbortController();
    pinAbortRef.current[kind] = controller;
    setAddress((current) => ({ ...current, pincode: value }));
    if (value.length < 6) { setStatus({ state: "idle", message: "" }); return; }
    setStatus({ state: "loading", message: "" });
    try {
      const response = await fetch(`/api/pincode/${value}`, { signal: controller.signal, cache: "no-store" });
      if (!response.ok) throw new Error("PIN code not found");
      const result = await response.json();
      if (requestId !== pinRequestRef.current[kind]) return;
      const location = result?.data;
      if (!location?.city || !location?.state) throw new Error("PIN code not found");
      setAddress((current) => ({ ...current, city: location.city, state: location.state }));
      setStatus({ state: "success", message: `${location.city}, ${location.state}` });
    } catch {
      if (controller.signal.aborted || requestId !== pinRequestRef.current[kind]) return;
      setStatus({ state: "error", message: "Location lookup unavailable; verify the city and state" });
    }
  }, []);

  const handleAddressPaste = (kind: "pickup" | "delivery") => (event: React.ClipboardEvent<HTMLInputElement>) => {
    const parsed = parsePastedAddress(event.clipboardData.getData("text"));
    if (!parsed) return;
    event.preventDefault();
    const setAddress = kind === "pickup" ? setPickup : setDelivery;
    const setPerson = kind === "pickup" ? setPickupPerson : setDeliveryPerson;
    setAddress((current) => ({ ...current, line: parsed.line }));
    setPerson((current) => ({ ...current, name: parsed.name || current.name, phone: parsed.phone || current.phone }));
    // This handler runs only after a user paste event; the callback performs the async PIN lookup.
    // eslint-disable-next-line react-hooks/refs
    if (parsed.pincode) void lookupPincode(kind, parsed.pincode);
  };

  const downloadDc = () => {
    void createChallanPdf([{ ...dc, paymentMode, codAmount, from: pickup.line, to: delivery.line }]).then(() => { setDcOpen(false); setNotice("Delivery Challan PDF created and downloaded"); }).catch(() => setNotice("Unable to create the Delivery Challan PDF"));
  };

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (kycStatus?.approved !== true) {
      setNotice(kycStatus ? "Complete client verification before booking a shipment." : "Checking client verification. Please wait before continuing.");
      return;
    }
    if (!selectedSavedPickupId || !selectedSavedConsigneeId) {
      setNotice(savedPickups.length
        ? "Select both the pickup and delivery warehouses before continuing."
        : "No Delhivery warehouses are available. Add the addresses in Warehouses before booking.");
      return;
    }
    if (!invoices.length) {
      setNotice("");
      setInvoicePromptOpen(true);
      return;
    }
    if (!invoiceNumber.trim() || invoiceNumber.trim().length > 25) {
      setNotice("Enter the invoice number (up to 25 characters) before continuing.");
      return;
    }
    if (paymentMode === "COD" && (!codAmount || Number(codAmount) <= 0)) {
      setNotice("Enter a valid amount to collect for COD");
      return;
    }
    if (!validPhone(pickupPerson.phone) || !validPhone(deliveryPerson.phone)) {
      setNotice("Enter valid 10-digit mobile numbers for the Consignor and Consignee");
      return;
    }
    if ((pickupPinStatus.state === "error" && (!pickup.city || !pickup.state)) || (deliveryPinStatus.state === "error" && (!delivery.city || !delivery.state))) {
      setNotice("Check the PIN codes before continuing");
      return;
    }
    if (!shipmentDetails.description || Number(shipmentDetails.weight) <= 0 || Number(shipmentDetails.pieces) < 1) {
      setNotice("Complete the shipment description, weight, and pieces");
      return;
    }
    if (!shipmentDetails.value || Number(shipmentDetails.value) <= 0) {
      setNotice("Enter the shipment value in INR");
      return;
    }
    if (Number(shipmentDetails.value) >= EWAY_THRESHOLD && !ewayBill) {
      setNotice("An E-Way bill is compulsory at or above ₹50,000");
      return;
    }
    if (Number(shipmentDetails.value) >= EWAY_THRESHOLD && !/^\d{12}$/.test(ewayBillNumber)) {
      setNotice("Enter the valid 12-digit E-Way bill number");
      return;
    }
    const count = Number(shipmentDetails.pieces);
    const dimensions = boxDimensions;
    const dimensionBoxes = dimensions.reduce((sum, item) => sum + Number(item.boxCount), 0);
    if (!Number.isInteger(count) || count < 1 || dimensions.some((item) => Number(item.length) <= 0 || Number(item.width) <= 0 || Number(item.height) <= 0 || !Number.isInteger(Number(item.boxCount)) || Number(item.boxCount) < 1)) {
      setNotice("Enter positive dimensions and a whole box count for every row");
      return;
    }
    if (dimensionBoxes !== count) {
      setNotice(`Dimension rows describe ${dimensionBoxes} boxes; Pieces / boxes must be ${count}`);
      return;
    }
    setNotice("");
    setBookingNotice("");
    setWarehouseCheckNotice("");
    setBookingDiagnostic(null);
    setShowReview(true);
  };

  const parseBulkFile = async () => {
    if (!bulkFile || !workspaceActive.current || bulkRun.current) { setBulkNotice("Choose a .csv or .xlsx file first"); return; }
    const validation = ++fileValidationVersion.current;
    setValidatingBulkFile(true);
    bulkInvoiceVersion.current.clear();
    setBulkRows([]);
    setBulkBatchId("");
    setBulkFileHash("");
    setBulkQuoteRevision("");
    setBulkAssignCourier("");
    setBulkNotice("");
    const extension = bulkFile.name.toLowerCase().split(".").pop();
    try {
      if (extension !== "csv" && extension !== "xlsx") {
        setBulkNotice("Choose a .csv or .xlsx file.");
        return;
      }
      const digest = await crypto.subtle.digest("SHA-256", await bulkFile.arrayBuffer());
      const fingerprint = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
      if (fileValidationVersion.current !== validation || !workspaceActive.current) return;
      if (attemptedBulkFiles.current.has(fingerprint)) { setBulkNotice("This exact file already had booking attempts in this workspace. Check All Shipments and upload a corrected file excluding confirmed and pending rows."); return; }
      const parsed = extension === "csv" ? makeBulkRows(parseBulkBookingCsv(await bulkFile.text())) : await parseXlsx(bulkFile);
      if (fileValidationVersion.current !== validation) return;
      if (!parsed.length) { setBulkNotice("No shipment rows found. Download the template and add at least one shipment."); return; }
      setBulkBatchId(crypto.randomUUID());
      setBulkFileHash(fingerprint);
      setBulkRows(parsed);
      setBulkNotice(`${parsed.length} shipment row${parsed.length === 1 ? "" : "s"} ready for review`);
    } catch (error) {
      if (fileValidationVersion.current !== validation) return;
      const detail = error instanceof Error && error.message.startsWith("CSV row ") ? error.message : `This ${extension?.toUpperCase() ?? "file"} could not be read. Please check the template and try again.`;
      setBulkNotice(detail);
    } finally {
      if (fileValidationVersion.current === validation) setValidatingBulkFile(false);
    }
  };

  const attachBulkInvoice = async (rowId: string, input: HTMLInputElement) => {
    if (bulkRun.current || !workspaceActive.current) return;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    const batch = fileValidationVersion.current;
    const version = (bulkInvoiceVersion.current.get(rowId) ?? 0) + 1;
    bulkInvoiceVersion.current.set(rowId, version);
    setBulkRows(current => current.map(row => row.id === rowId ? { ...row, invoice: null } : row));
    setBulkNotice("");
    try {
      if (!isAllowedDocument(file) || !await documentHasSignature(file)) throw new Error("Select a non-empty valid PDF, JPG or PNG up to 10 MB.");
      if (workspaceActive.current && batch === fileValidationVersion.current && bulkInvoiceVersion.current.get(rowId) === version) setBulkRows(current => current.map(row => row.id === rowId ? { ...row, invoice: file } : row));
    } catch {
      if (workspaceActive.current && batch === fileValidationVersion.current && bulkInvoiceVersion.current.get(rowId) === version) setBulkNotice("Select a non-empty valid PDF, JPG or PNG up to 10 MB. The invalid invoice was not attached.");
    }
  };

  const downloadFailedRows = () => {
    const failed = bulkRows.filter((row) => row.errors.length);
    const lines = [[...bulkHeaders, "errors"].join(","), ...failed.map((row) => [row.from, row.to, row.originCity, row.originState, row.originPincode, row.destinationCity, row.destinationState, row.destinationPincode, row.consignor, row.consignee, row.consignorPhone, row.consigneePhone, row.description, row.weight, row.pieces, row.shipmentValue, row.invoiceAvailable ? "yes" : "no", row.paymentMode, row.codAmount, row.ewayBillAvailable || row.ewayBill ? "yes" : "no", row.dcNumber, row.dcDate, row.dcSeller, row.dcBuyer, row.dcValue, row.dcReason, row.boxLengthCm, row.boxWidthCm, row.boxHeightCm, row.invoiceNumber, row.boxGroups, row.errors.join(" | ")] .map((value) => `"${(/^[=+\-@\t\r]/.test(value.trimStart()) ? "'" + value : value).replaceAll('"', '""')}"`).join(","))];
    downloadText("pss-failed-shipments.csv", lines.join("\n"), "text/csv");
  };

  const downloadBulkDcs = () => {
    const dcs = bulkRows.filter((row) => !row.invoiceAvailable && !row.errors.length).map((row) => ({ number: row.dcNumber || row.id, date: row.dcDate || new Date().toISOString().slice(0, 10), seller: row.dcSeller || row.from, buyer: row.dcBuyer || row.to, value: row.dcValue || row.shipmentValue, reason: row.dcReason || "Shipment without invoice", from: row.from, to: row.to, paymentMode: row.paymentMode, codAmount: row.codAmount }));
    if (dcs.length) void createChallanPdf(dcs).catch(() => setBulkNotice("Unable to create the bulk Delivery Challan PDF"));
  };

  const confirmSingle = async () => {
    if (!workspaceActive.current || singleSubmitInFlight.current || singleSubmitting || !selectedCourier) return;
    if (kycStatus?.approved !== true) {
      setBookingNotice(kycStatus ? "Complete client verification before booking a shipment." : "Client verification is still loading. Please wait before booking.");
      return;
    }
    const courier = couriers.find((item) => item.id === selectedCourier);
    if (!courier) {
      setBookingNotice("That courier is no longer available. Select an available courier and review its price.");
      return;
    }
    if (courier.provider.toLowerCase().includes("delhivery") && (!selectedSavedPickupId || !selectedSavedConsigneeId)) {
      setBookingNotice("Select both pickup and delivery warehouses before booking. Booking addresses must come from Warehouses.");
      return;
    }
    setWarehouseCheckNotice("");
    setBookingNotice("");
    setBookingDiagnostic(null);
    singleSubmitInFlight.current = true;
    setSingleSubmitting(true);

    if (courier.provider.toLowerCase().includes("delhivery")) {
      const controller = new AbortController();
      warehouseCheckInFlight.current = controller;
      setBookingPhase("checking_warehouse");
      let verified = false;
      try {
        const latest = await readExactWarehouse(pssApi, selectedSavedPickupId, controller.signal);
        if (controller.signal.aborted) return;
        const refreshed = latest ? savedAddressRecord(latest) : null;
        const blocker = pickupWarehouseBlock(latest, courier.accountId || courier.id, { ...pickup, name: pickupPerson.name, phone: pickupPerson.phone }, refreshed
          ? { ...refreshed.address, name: refreshed.contact.name, phone: refreshed.contact.phone }
          : null);
        if (blocker) {
          if (blocker === "changed") {
            setSelectedSavedPickupId("");
            setPickupWarehouseSnapshot(null);
          }
          const notice = {
            missing: "The selected pickup warehouse is no longer available. Edit the shipment and select it again.",
            account: "This pickup warehouse belongs to a different Delhivery account. Select a compatible courier or edit the shipment and choose the matching warehouse.",
            unverified: "Delhivery has not verified this pickup warehouse. Open the selected warehouse in a new tab, verify it, then return and confirm again.",
            changed: "The pickup warehouse address or contact changed since review. Edit the shipment, reselect the warehouse, and review the quote again.",
          }[blocker];
          // Keep the directory selection current without changing the reviewed address.
          if (refreshed) {
            setSavedPickups((current) => current.map((warehouse) => warehouse.id === refreshed.id ? refreshed : warehouse));
            if (blocker !== "changed") setPickupWarehouseSnapshot(refreshed);
          }
          setWarehouseCheckNotice(notice);
          return;
        }
        verified = true;
      } catch (error) {
        if (controller.signal.aborted) return;
        const status = (error as { status?: number } | null)?.status;
        const details = getPssErrorDetails(error);
        setWarehouseCheckNotice(status === 404
          ? "The pickup warehouse could not be found. Confirm the warehouse is still available or contact support with the reference below."
          : status === 401 || status === 403
            ? details.message
            : "Could not check the current pickup warehouse status. Try confirming again. No booking was submitted by this check.");
        setBookingDiagnostic({ technicalMessage: details.technicalMessage, requestId: details.requestId });
        return;
      } finally {
        warehouseCheckInFlight.current = null;
        if (!verified) {
          singleSubmitInFlight.current = false;
          if (!controller.signal.aborted) {
            setSingleSubmitting(false);
            setBookingPhase("idle");
          }
        }
      }
    }
    const idempotencyKey = singleAttemptId || `shipment-${courier.accountId || courier.id}-${selectedSavedPickupId || "warehouse"}-${crypto.randomUUID()}`;
    setSingleAttemptId(idempotencyKey);
    const declaredWeight = Number(shipmentDetails.weight) || 1;
    const declaredValue = Number(shipmentDetails.value) || Number(dc.value) || 0;
    const dimensions = boxDimensions.map((item) => ({
      length: Number(item.length),
      width: Number(item.width),
      height: Number(item.height),
      quantity: Number(item.boxCount) || 1,
    }));
    const firstDimension = dimensions[0];
    const volumetricWeight = dimensions.reduce((sum, item) => sum + (item.length * item.width * item.height * item.quantity) / 5000, 0);
    const originAddress = { ...pickup, name: pickupPerson.name, phone: pickupPerson.phone };
    const destinationAddress = { ...delivery, name: deliveryPerson.name, phone: deliveryPerson.phone };
    const documentReference = invoiceNumber.trim();
    const resolvedOrderId = orderId.trim() || documentReference;
    if (!resolvedOrderId) {
      setSingleAttemptId("");
      singleSubmitInFlight.current = false;
      setSingleSubmitting(false);
      setBookingNotice("Enter an Order ID or invoice number before booking.");
      return;
    }
    if (!documentReference) {
      setSingleAttemptId("");
      singleSubmitInFlight.current = false;
      setSingleSubmitting(false);
      setBookingNotice("An invoice number is required before booking this shipment.");
      return;
    }
    if (documentReference.length > 25) {
      setSingleAttemptId("");
      singleSubmitInFlight.current = false;
      setSingleSubmitting(false);
      setBookingNotice("Delhivery invoice numbers must be 25 characters or fewer.");
      return;
    }
    let invoiceDocuments: Array<{ name: string; content_type: string; body_base64: string; invoice_number: string }>;
    try {
      const preparedByKey = new Map(preparedInvoices.map((item) => [item.key, item]));
      if (invoices.some((file) => !preparedByKey.get(invoiceFileKey(file))?.body_base64)) throw new Error("Invoice upload is still in progress. Please wait a moment and try again.");
      invoiceDocuments = invoices.map((file) => {
        const prepared = preparedByKey.get(invoiceFileKey(file))!;
        return { name: prepared.name, content_type: prepared.content_type, body_base64: prepared.body_base64, invoice_number: documentReference };
      });
    } catch (error) {
      setSingleAttemptId("");
      singleSubmitInFlight.current = false;
      setSingleSubmitting(false);
      setBookingNotice(`Invoice processing failed: ${getPssErrorDetails(error, "The invoice could not be read. Please upload it again.").message}`);
      return;
    }
    setBookingPhase("validating");
    setBookingNotice("Validating booking details and the PSS price…");
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    setBookingPhase("submitting");
    setBookingNotice("Submitting the booking to Delhivery…");
    try {
      const result = await pssApi<{ data: { id: string; status: string; pricing_amount?: number; provider_status?: string; provider_sync_status?: string; provider_pending?: boolean; provider_booking_id?: string | null; retry_at?: string; message?: string; tracking_number?: string | null; lr_number?: string | null; master_awb?: string | null; provider_reference?: string | null } }>("/v1/shipments", {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey },
        body: JSON.stringify({
          description: shipmentDetails.description,
          total_weight_kg: declaredWeight,
          volumetric_weight_kg: volumetricWeight,
          dimensions,
          length: firstDimension?.length,
          width: firstDimension?.width,
          height: firstDimension?.height,
          declared_value: declaredValue,
          invoice_reference: documentReference,
          invoice_number: documentReference,
          order_id: resolvedOrderId,
          pieces: Number(shipmentDetails.pieces) || 1,
          origin: `${pickup.city}, ${pickup.state}`,
          destination: `${delivery.city}, ${delivery.state}`,
          origin_address: originAddress,
          destination_address: destinationAddress,
          consignee: deliveryPerson.name,
          provider: "delhivery",
          warehouse_id: selectedSavedPickupId || undefined,
          destination_warehouse_id: selectedSavedConsigneeId || undefined,
          pricing_quote_id: reviewQuote?.quote_id,
          provider_account_id: courier.accountId || undefined,
          payment_mode: paymentMode,
          appointment_delivery: appointmentDelivery,
          csd_army_mall: Boolean(deliveryService),
          delivery_service: deliveryService || undefined,
          risk_type: riskType,
          rov_type: riskType === "carrier",
          cod_amount: paymentMode === "COD" ? Number(codAmount) || 0 : 0,
          // Prefer the number entered by the user for Delhivery's E-Way bill field.
          e_waybill_no: ewayBillNumber.trim() || undefined,
          // EDD is a provider-supplied delivery date, not a confirmation
          // status. Delhivery may return no EDD at booking time.
          edd: null,
          invoice_documents: invoiceDocuments,
          ...(ewayBill ? {
            eway_document: {
              name: `eway-bill-${ewayBill.name}`,
              content_type: documentContentType(ewayBill),
              body_base64: await fileAsBase64(ewayBill),
            },
          } : {}),
        }),
      });
      setBookingAmount(Number(result.data.pricing_amount ?? 0));
      const lrOrAwb = result.data.lr_number || result.data.master_awb || result.data.provider_reference || result.data.tracking_number;
      // Delhivery/Worker may describe the same accepted-but-not-yet-numbered
      // shipment as pending, provider_pending, accepted, or manifested. None
      // of these states is a booking confirmation without an LR/AWB; keep the
      // shipment in the truthful pending path and poll the same PSS record.
      const providerQueued = result.data.provider_pending === true || ["pending", "provider_pending", "accepted", "manifested"].includes(String(result.data.provider_status ?? "").toLowerCase()) || ["pending", "provider_pending"].includes(String(result.data.provider_sync_status ?? "").toLowerCase()) || result.data.retry_at === "scheduled";
      if (lrOrAwb) {
        setSingleProviderPending(false);
        setSingleCompleted(true);
        setBookingPhase("idle");
        setBookingNotice(`Booking confirmed with LR/AWB ${lrOrAwb}.`);
      } else if (providerQueued) {
        // A successful POST can precede Delhivery publishing the LR/AWB. The
        // shipment is accepted and will reconcile into All Shipments; it must
        // not be presented as a failed booking merely because the reference is
        // asynchronous.
        setSingleProviderPending(true);
        setSingleCompleted(true);
        setBookingPhase("idle");
        setBookingNotice(result.data.message || "Booking accepted by Delhivery. The LR/AWB is being published and will appear in All Shipments shortly.");
        void (async () => {
          for (let attempt = 0; attempt < 30; attempt += 1) {
            await new Promise<void>((resolve) => window.setTimeout(resolve, 3000));
            try {
              const detail = await pssApi<{ data?: { lr_number?: string | null; master_awb?: string | null; provider_reference?: string | null; tracking_number?: string | null } }>(`/v1/shipments/${encodeURIComponent(result.data.id)}`);
              const reference = detail.data?.lr_number || detail.data?.master_awb || detail.data?.provider_reference || detail.data?.tracking_number;
              if (reference) {
                setSingleProviderPending(false);
                setBookingNotice(`Booking confirmed with LR/AWB ${reference}.`);
                return;
              }
            } catch {
              return;
            }
          }
          // Keep the accepted booking visibly pending after the first polling
          // window. Delhivery can publish the LR after this page stops polling;
          // clearing the pending state here makes the screen claim an
          // immediate confirmation while still showing a pending notice.
          setSingleProviderPending(true);
          setBookingNotice("Booking accepted by Delhivery. The LR/AWB is still pending; refresh All Shipments to check the provider update.");
        })();
      } else {
        throw new Error("Delhivery did not return an LR/AWB during the booking attempt.");
      }
    } catch (error) {
      const details = getPssErrorDetails(error, "Unable to save booking.");
      const errorPayload = (error as { payload?: unknown })?.payload;
      const errorRecord = errorPayload && typeof errorPayload === "object" ? errorPayload as Record<string, unknown> : {};
      const errorBody = errorRecord.error && typeof errorRecord.error === "object" ? errorRecord.error as Record<string, unknown> : {};
      const errorData = errorRecord.data && typeof errorRecord.data === "object" ? errorRecord.data as Record<string, unknown> : {};
      const acceptedShipmentId = typeof errorData.id === "string" ? errorData.id.trim() : "";
      const providerAcceptedWithoutReference = acceptedShipmentId && (
        errorBody.code === "PROVIDER_LR_TIMEOUT"
        || /accepted the manifest|accepted the booking|lr\/awb/i.test(String(errorBody.message ?? errorBody.user_safe_message ?? ""))
      );
      if (providerAcceptedWithoutReference) {
        setSingleProviderPending(true);
        setSingleCompleted(true);
        setBookingPhase("idle");
        setBookingNotice("Delhivery accepted the booking, but the LR/AWB was not published in the first response. We are checking the same shipment without creating another manifest.");
        void (async () => {
          for (let attempt = 0; attempt < 30; attempt += 1) {
            await new Promise<void>((resolve) => window.setTimeout(resolve, 3000));
            try {
              const detail = await pssApi<{ data?: { lr_number?: string | null; master_awb?: string | null; provider_reference?: string | null; tracking_number?: string | null } }>(`/v1/shipments/${encodeURIComponent(acceptedShipmentId)}`);
              const reference = detail.data?.lr_number || detail.data?.master_awb || detail.data?.provider_reference || detail.data?.tracking_number;
              if (reference) {
                setSingleProviderPending(false);
                setBookingNotice(`Booking confirmed with LR/AWB ${reference}.`);
                return;
              }
            } catch {
              return;
            }
          }
          setSingleProviderPending(true);
          setBookingNotice("Delhivery accepted the booking, but the LR/AWB is still pending. Refresh All Shipments to check the same shipment; do not submit it again.");
        })();
        return;
      }
      setBookingPhase("idle");
      setBookingNotice(`Booking failed: ${details.message}`);
      setBookingDiagnostic({ technicalMessage: details.technicalMessage, requestId: details.requestId });
      if (details.category !== "network") {
        setSingleAttemptId("");
      }
    } finally {
      singleSubmitInFlight.current = false;
      setSingleSubmitting(false);
    }
  };
  const postBulkBooking = async (sourceRow: number, attempt: BulkBookingRequest): Promise<BulkBookingOutcome> => {
    try {
      const result = await pssApi<{ data: Parameters<typeof bulkBookingConfirmation>[0] & { id?: string } }>("/v1/shipments", {
        method: "POST", headers: { "Idempotency-Key": attempt.key }, body: attempt.body,
      });
      if (!result.data?.id) return { sourceRow, status: "failed", message: "The booking response was incomplete.", retry: attempt };
      return { sourceRow, status: bulkBookingConfirmation(result.data) };
    } catch (error) {
      const details = getPssErrorDetails(error, "The booking could not be saved.");
      const payload = (error as { payload?: { data?: { id?: unknown }; error?: { code?: unknown } } } | null)?.payload;
      if (typeof payload?.data?.id === "string" && payload.data.id.trim() && payload.error?.code === "PROVIDER_LR_TIMEOUT") return { sourceRow, status: "pending" };
      const reusable = ["network", "server", "auth"].includes(details.category) || details.providerCode === "BOOKING_IN_PROGRESS";
      return { sourceRow, status: "failed", message: details.message, requestId: details.requestId, retry: reusable ? attempt : undefined };
    }
  };
  const retryBulkRows = async () => {
    if (!workspaceActive.current || bulkRun.current || kycStatus?.approved !== true) return;
    const rows = bulkOutcomes.flatMap(row => row.status === "failed" && row.retry ? [{ sourceRow: row.sourceRow, attempt: row.retry }] : []);
    if (!rows.length) return;
    bulkRun.current = true;
    setBulkSubmitting(true);
    try {
      const updates = await runBulkBookingRows(rows, ({ sourceRow, attempt }) => postBulkBooking(sourceRow, attempt));
      setBulkOutcomes(current => mergeBulkBookingRetries(current, updates));
    } finally {
      bulkRun.current = false;
      setBulkSubmitting(false);
    }
  };
  const confirmBulkProduction = async () => {
    const validRows = bulkRows.filter((row) => !row.errors.length);
    if (kycStatus?.approved !== true) { setBookingNotice(kycStatus ? "Complete client verification before booking shipments." : "Client verification is still loading. Please wait before booking."); return; }
    if (!workspaceActive.current || bulkRun.current || bulkQuoteLoading || !bulkFileHash || !validRows.length || validRows.some(row => !bulkReady(row))) return;
    bulkRun.current = true;
    setBulkSubmitting(true);
    const batchId = bulkBatchId || crypto.randomUUID();
    setBulkBatchId(batchId);
    attemptedBulkFiles.current.add(bulkFileHash);
    setBookingNotice("Saving bulk bookings securely…");
    try {
      const results = await runBulkBookingRows(validRows, async (row): Promise<BulkBookingOutcome> => {
        try {
          const selectedCourier = couriers.find((courier) => courier.id === row.courier);
          if (!workspaceActive.current || !selectedCourier || !bulkReady(row) || !row.invoice) return { sourceRow: row.sourceRow, status: "failed", message: "Review the assigned courier and invoice before retrying. No booking was submitted for this row." };
          let invoiceDocuments: Array<{ name: string; content_type: string; body_base64: string; invoice_number: string }> = [];
          const invoiceNumber = row.invoiceNumber.trim();
          const contentType = documentContentType(row.invoice);
          if (!contentType) throw new Error("Unsupported invoice format");
          invoiceDocuments = [{ name: row.invoice.name, content_type: contentType, body_base64: await fileAsBase64(row.invoice), invoice_number: invoiceNumber }];
          const attempt = {
            key: `${batchId}-${row.id}-shipment`,
            body: JSON.stringify({
              order_id: `${batchId}-${row.id}`,
              invoice_reference: invoiceNumber,
              invoice_number: invoiceNumber,
              ...bulkPackageFields(row),
              description: row.description || row.consignor || row.from,
              origin: row.from,
              destination: row.to,
              origin_address: { name: row.consignor || row.from, phone: row.consignorPhone, line: row.from, city: row.originCity, state: row.originState, pincode: row.originPincode, country: "India" },
              destination_address: { name: row.consignee || row.to, phone: row.consigneePhone, line: row.to, city: row.destinationCity, state: row.destinationState, pincode: row.destinationPincode, country: "India" },
              consignee: row.consignee || row.to,
              total_weight_kg: Number(row.weight) || 1,

              declared_value: Number(row.shipmentValue) || 0,
              provider: "delhivery",
              ...bulkCommercialFields(row),
              provider_account_id: selectedCourier.accountId,
              pricing_quote_id: bulkQuoteFor(row)?.quote_id,
              invoice_documents: invoiceDocuments,
            }),
          };
          return await postBulkBooking(row.sourceRow, attempt);
        } catch {
          return { sourceRow: row.sourceRow, status: "failed", message: "The invoice could not be read. Choose a valid PDF, JPG, or PNG." };
        }
      });
      setBulkOutcomes(results);
      setBulkCompleted(true);
      setBookingNotice("");
    } finally {
      bulkRun.current = false;
      setBulkSubmitting(false);
    }
  };
  const resetBooking = () => { pickupSelectionChanged.current = true; setAppointmentDelivery(false); setDeliveryService(""); setPickup(emptyAddress); setDelivery(emptyAddress); setPickupPerson(emptyContact); setDeliveryPerson(emptyContact); setSelectedSavedPickupId(""); setSelectedSavedConsigneeId(""); setSavedName(""); setSavedConsigneeName(""); setShipmentDetails({ description: "", weight: "", pieces: "", value: "" }); setInvoices([]); setPreparedInvoices([]); setInvoiceNumber(""); setOrderId(""); setBoxDimensions([{ length: "", width: "", height: "", boxCount: "" }]); setEwayBill(null); setEwayBillNumber(""); setDc({ number: "", date: "", seller: "", buyer: "", value: "", reason: "" }); setPaymentMode("Prepaid"); setRiskType("owner"); setCodAmount(""); setSelectedCourier(null); setSingleAttemptId(""); setSingleSubmitting(false); setBookingPhase("idle"); setShowReview(false); setSingleCompleted(false); setSingleProviderPending(false); setWarehouseCheckNotice(""); setBookingAmount(null); setReviewQuote(null); setReviewQuoteError(""); setBookingNotice(""); setBookingDiagnostic(null); setNotice(""); setInvoicePromptOpen(false); };
  const addInvoiceFiles = async (files: File[]) => {
    const invalid = files.find((file) => !isAllowedDocument(file));
    if (invalid) { setNotice(`${invalid.name} must be a PDF, JPG, or PNG up to 10 MB`); return; }
    if (!files.length) return;
    setInvoicePromptOpen(false);
    setBookingPhase("saving_documents");
    setNotice("Preparing invoice documents securely…");
    try {
      const prepared = await Promise.all(files.map(async (file) => {
        const contentType = documentContentType(file);
        if (!contentType) throw new Error(`Unsupported invoice format: ${file.name}`);
        return { key: invoiceFileKey(file), name: file.name, content_type: contentType, body_base64: await fileAsBase64(file) };
      }));
      setInvoices((current) => [...current, ...files]);
      setPreparedInvoices((current) => [...current, ...prepared]);
      setBookingPhase("idle");
      setNotice("");
    } catch (error) {
      setBookingPhase("idle");
      setNotice(`Invoice processing failed: ${getPssErrorDetails(error, "The invoice could not be prepared. Please upload it again.").message}`);
    }
  };
  const removeInvoice = (index: number) => {
    const file = invoices[index];
    setInvoices((current) => current.filter((_, fileIndex) => fileIndex !== index));
    if (file) setPreparedInvoices((current) => current.filter((item) => item.key !== invoiceFileKey(file)));
  };
  const milestoneStep = showReview ? 4 : selectedCourier ? 3 : invoices.length ? 2 : 1;
  const milestones = ["Shipment details", "Documentation", "PSS service", "Review"];

  if (singleCompleted) {
    return <div className="mx-auto flex w-full max-w-xl flex-col items-center justify-center space-y-5 py-20 text-center"><span className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600"><Check className="h-7 w-7" /></span><div><h1 className="text-2xl font-semibold tracking-tight">{singleProviderPending ? "Booking accepted" : "Booking confirmed"}</h1><p className="mt-2 text-sm text-muted-foreground">{singleProviderPending ? "Delhivery accepted the shipment. The LR/AWB is being published and will appear here as soon as the provider makes it available." : "The shipment was booked with Delhivery and the LR/AWB is available."}</p></div><div className="w-full rounded-xl border border-border bg-card p-4 text-left shadow-xs"><div className="flex items-center justify-between text-sm"><span className="text-muted-foreground">Service</span><span className="font-semibold">Delhivery B2B</span></div><div className="mt-2 flex items-center justify-between text-sm"><span className="text-muted-foreground">Pickup scheduling</span><span className="font-semibold">Handled separately</span></div><div className="mt-2 flex items-center justify-between text-sm"><span className="text-muted-foreground">PSS billed amount</span><span className="font-semibold">{bookingAmount !== null ? `₹${bookingAmount.toLocaleString("en-IN", { minimumFractionDigits: 2 })}` : "Shown on invoice"}</span></div></div><p role="status" className="text-xs text-primary">{bookingNotice}</p><button type="button" onClick={resetBooking} className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary/90"><Package className="h-4 w-4" /> Book another shipment</button></div>;
  }

  if (bulkCompleted) {
    const result = summarizeBulkBookings(bulkOutcomes);
    const skipped = bulkRows.length - bulkOutcomes.length;
    return <div className="mx-auto flex w-full max-w-xl flex-col items-center space-y-5 py-12 text-center">
      <h1 className="text-2xl font-semibold tracking-tight">{result.failed ? "Bulk booking needs attention" : result.pending ? "Bulk bookings submitted" : "Bulk bookings confirmed"}</h1>
      <p role="status" className="text-sm text-muted-foreground">{result.confirmed} confirmed · {result.pending} awaiting LR/AWB · {result.failed} need attention{skipped ? ` · ${skipped} invalid rows not submitted` : ""}</p>
      {result.pending > 0 && <p className="text-xs text-muted-foreground">Check All Shipments for pending LR/AWB numbers. Don’t upload these rows again.</p>}
      {result.failed > 0 && <ul className="w-full space-y-2 text-left text-sm">{bulkOutcomes.map(row => row.status === "failed" && <li key={row.sourceRow} className="rounded-lg border border-border p-3"><strong>Row {row.sourceRow}:</strong> {row.message}{row.requestId && <span className="block text-xs text-muted-foreground">Request ID: {row.requestId}</span>}</li>)}</ul>}
      {result.retryable > 0 && <button type="button" disabled={bulkSubmitting} onClick={() => void retryBulkRows()} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60">{bulkSubmitting ? "Retrying…" : `Retry ${result.retryable} unresolved rows`}</button>}
      {result.failed > result.retryable && <p className="text-xs text-muted-foreground">Check All Shipments before uploading a correction. Exclude confirmed and pending rows from any new file.</p>}
      <button type="button" disabled={bulkSubmitting} onClick={() => { setBulkCompleted(false); setShowBulkReview(false); fileValidationVersion.current++; bulkInvoiceVersion.current.clear(); setBulkRows([]); setBulkFile(null); setBulkBatchId(""); setBulkFileHash(""); setBulkQuoteRevision(""); setBulkOutcomes([]); setBulkNotice(""); setBookingNotice(""); }} className="rounded-lg border border-border px-4 py-2 text-sm font-semibold disabled:opacity-60">Upload another file</button>
    </div>;
  }

  if (showBulkReview) {
    const failedCount = bulkRows.filter((row) => row.errors.length).length;
    const readyRows = bulkRows.filter((row) => !row.errors.length);
    return (
      <div className="pss-page-enter w-full space-y-6 pb-10">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between"><div><button type="button" disabled={bulkSubmitting} onClick={() => { setShowBulkReview(false); setBulkOpen(true); }} className="mb-3 inline-flex items-center gap-1 text-xs font-semibold text-muted-foreground hover:text-foreground"><ChevronLeft className="h-3.5 w-3.5" /> Back to upload</button><h1 className="text-2xl font-semibold tracking-tight">Review bulk shipments</h1><p className="mt-1 text-sm text-muted-foreground">Review each shipment; the Worker resolves the pickup facility from each row’s consignor address. Explicitly select a courier and attach a real invoice before booking.</p></div><button type="button" onClick={downloadBulkDcs} className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-input bg-background px-3 text-xs font-semibold hover:bg-accent"><Download className="h-3.5 w-3.5" /> Download supplementary DCs</button></div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4"><div className="rounded-xl border border-border bg-card p-3 shadow-xs"><p className="text-xs text-muted-foreground">Total rows</p><p className="mt-1 text-xl font-semibold">{bulkRows.length}</p></div><div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3"><p className="text-xs text-emerald-700 dark:text-emerald-300">Ready</p><p className="mt-1 text-xl font-semibold text-emerald-700 dark:text-emerald-300">{readyRows.filter(row => bulkReady(row)).length}</p></div><div className="rounded-xl border border-destructive/20 bg-destructive/5 p-3"><p className="text-xs text-destructive">Failed</p><p className="mt-1 text-xl font-semibold text-destructive">{failedCount}</p></div><div className="rounded-xl border border-border bg-card p-3 shadow-xs"><p className="text-xs text-muted-foreground">Needs attention</p><p className="mt-1 text-xl font-semibold">{readyRows.filter((row) => !bulkReady(row)).length}</p></div></div>
        <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between"><div><p className="text-sm font-semibold">Delhivery B2B bulk booking</p><p className="mt-1 text-xs text-muted-foreground">The assigned PSS rate card is applied when each shipment is booked. Courier rates are never shown.</p></div><div className="relative w-full sm:w-72"><button type="button" aria-haspopup="listbox" disabled={bulkSubmitting} aria-expanded={bulkCourierMenuOpen} onClick={() => setBulkCourierMenuOpen((open) => !open)} className="flex h-10 w-full items-center justify-between rounded-lg border border-input bg-background px-3 text-left text-sm text-foreground shadow-xs transition hover:border-primary/50 focus:border-primary focus:outline-none focus:ring-4 focus:ring-primary/10"><span className={bulkAssignCourier ? "text-foreground" : "text-muted-foreground"}>{bulkAssignCourier ? `${couriers.find((courier) => courier.id === bulkAssignCourier)?.name} · PSS pricing applied at booking` : "Use Delhivery B2B for all valid"}</span><ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${bulkCourierMenuOpen ? "rotate-180" : ""}`} /></button>{bulkCourierMenuOpen && <div role="listbox" className="absolute right-0 top-full z-30 mt-2 w-full overflow-hidden rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-xl"><button type="button" disabled={bulkSubmitting} onClick={() => { setBulkAssignCourier(""); setBulkCourierMenuOpen(false); setBulkRows(current => current.map(row => ({...row, courier: ""}))); }} className={`flex w-full items-center rounded-lg px-3 py-2.5 text-left text-sm transition ${!bulkAssignCourier ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground"}`}>Select Delhivery B2B for all valid</button>{couriers.map((courier) => <button type="button" role="option" disabled={bulkSubmitting} aria-selected={bulkAssignCourier === courier.id} key={courier.id} onClick={() => { setBulkAssignCourier(courier.id); setBulkCourierMenuOpen(false); setBulkRows((current) => current.map((row) => row.errors.length ? row : { ...row, courier: courier.id })); }} className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-sm transition ${bulkAssignCourier === courier.id ? "bg-primary/10 font-semibold text-primary" : "text-foreground hover:bg-accent"}`}><span>{courier.name}</span><span className="text-xs text-muted-foreground">PSS rate card</span></button>)}</div>}</div></div>
         <div className="rounded-xl border border-primary/20 bg-primary/5 p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-sm font-semibold">Client-visible PSS wallet debit</p><p className="mt-1 text-xs text-muted-foreground">Amounts are calculated by the PSS Delhivery B2B rate card. Courier costs are never displayed.</p></div>{bulkQuoteLoading ? <span className="text-xs font-semibold text-muted-foreground">Calculating {readyRows.length} shipment{readyRows.length === 1 ? "" : "s"}…</span> : readyRows.every((row) => bulkQuoteFor(row)) ? <span className="text-xl font-semibold">₹{readyRows.reduce((sum, row) => sum + Number(bulkQuoteFor(row)?.total ?? 0), 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</span> : <span className="text-xs font-semibold text-destructive">Some PSS quotes are unavailable</span>}</div>{readyRows.length > 0 && readyRows.every((row) => bulkQuoteFor(row)) && <div className="mt-3 grid gap-2 border-t border-primary/10 pt-3 sm:grid-cols-2">{readyRows.map((row) => <p key={row.id} className="text-xs text-muted-foreground">{row.from} → {row.to} <span className="font-semibold text-foreground">₹{Number(bulkQuoteFor(row)?.total ?? 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</span></p>)}</div>}{readyRows.some(row => bulkQuoteFor(row)?.pricing_matrix_fallback) && <p role="status" className="mt-3 rounded-lg border border-amber-300/50 bg-amber-50 px-3 py-2 text-xs text-amber-900">This bulk quote uses the Standard B2B matrix because an account-specific rate matrix is not configured. The displayed amount is not a courier-specific rate.</p>}</div>
        {failedCount > 0 && <div className="flex flex-col gap-3 rounded-xl border border-destructive/20 bg-destructive/5 p-4 sm:flex-row sm:items-center sm:justify-between"><div><p className="text-sm font-semibold text-destructive">{failedCount} booking{failedCount === 1 ? "" : "s"} failed validation</p><p className="mt-1 text-xs text-muted-foreground">These rows cannot be assigned because one or more required fields are invalid. Courier serviceability is checked when enabled.</p></div><button type="button" onClick={downloadFailedRows} className="inline-flex h-8 items-center justify-center gap-2 rounded-lg border border-destructive/20 bg-background px-3 text-xs font-semibold text-destructive hover:bg-destructive/5"><Download className="h-3.5 w-3.5" /> Download failed rows</button></div>}
        <div className="overflow-hidden rounded-xl border border-border bg-card shadow-xs"><div className="hidden grid-cols-[1.3fr_1.3fr_1fr_180px] gap-4 border-b border-border bg-muted/40 px-4 py-3 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground md:grid"><span>From</span><span>To</span><span>Payment</span><span>Courier</span></div><div className="divide-y divide-border">{bulkRows.map((row) => <div key={row.id} className={`grid gap-3 px-4 py-4 md:grid-cols-[1.3fr_1.3fr_1fr_180px] md:items-center ${row.errors.length ? "bg-destructive/3" : ""}`}><div><p className="text-sm font-semibold">{row.from || "Missing from address"}</p><p className="mt-0.5 text-[11px] text-muted-foreground">PIN {row.originPincode || "—"}</p></div><div><p className="text-sm font-semibold">{row.to || "Missing to address"}</p><p className="mt-0.5 text-[11px] text-muted-foreground">PIN {row.destinationPincode || "—"}</p></div><div><span className={`rounded-full px-2 py-1 text-[11px] font-semibold ${row.paymentMode === "COD" ? "bg-amber-500/10 text-amber-700 dark:text-amber-300" : "bg-muted text-muted-foreground"}`}>{row.paymentMode}{row.paymentMode === "COD" && ` · ₹${row.codAmount}`}</span>{row.dimensions.length > 0 && <p className="mt-2 text-[11px] text-muted-foreground">{row.dimensions.map(d => `${d.length} × ${d.width} × ${d.height} cm (${d.quantity})`).join("; ")}</p>}{!row.invoiceAvailable && <p className="mt-2 text-[11px] text-violet-600">Download the supplementary DC above. Client-panel booking still requires an invoice file and actual invoice number; DC-only booking is not available here.</p>}</div><div>{row.errors.length ? <div><span className="inline-flex rounded-full bg-destructive/10 px-2 py-1 text-[11px] font-semibold text-destructive">Failed</span><p className="mt-2 text-[11px] leading-4 text-destructive">{row.errors.join(" · ")}</p></div> : <div className="relative"><button type="button" aria-label={`Courier for ${row.from} to ${row.to}`} disabled={bulkSubmitting} aria-expanded={bulkRowCourierMenuOpen === row.id} onClick={() => setBulkRowCourierMenuOpen((open) => open === row.id ? null : row.id)} className="flex h-10 w-full items-center justify-between rounded-lg border border-input bg-background px-3 text-left text-sm text-foreground shadow-xs transition hover:border-primary/50 focus:border-primary focus:outline-none focus:ring-4 focus:ring-primary/10"><span className={row.courier ? "text-foreground" : "text-muted-foreground"}>{row.courier ? couriers.find((courier) => courier.id === row.courier)?.name : "Select courier"}</span><ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${bulkRowCourierMenuOpen === row.id ? "rotate-180" : ""}`} /></button>{bulkRowCourierMenuOpen === row.id && <div role="listbox" className="absolute right-0 top-full z-30 mt-2 w-full min-w-48 overflow-hidden rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-xl"><button type="button" disabled={bulkSubmitting} onClick={() => { setBulkRows((current) => current.map((item) => item.id === row.id ? { ...item, courier: "" } : item)); setBulkRowCourierMenuOpen(null); }} className={`flex w-full items-center rounded-lg px-3 py-2.5 text-left text-sm transition ${!row.courier ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground"}`}>Select courier</button>{couriers.map((courier) => <button type="button" role="option" disabled={bulkSubmitting} aria-selected={row.courier === courier.id} key={courier.id} onClick={() => { setBulkRows((current) => current.map((item) => item.id === row.id ? { ...item, courier: courier.id } : item)); setBulkRowCourierMenuOpen(null); }} className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-sm transition ${row.courier === courier.id ? "bg-primary/10 font-semibold text-primary" : "text-foreground hover:bg-accent"}`}><span>{courier.name}</span><span className="text-xs text-muted-foreground">{courier.rate}</span></button>)}</div>}</div>}{!row.errors.length && <label className="mt-2 grid gap-1 text-xs font-medium text-foreground"><span className="flex items-center gap-1.5 break-words"><Upload aria-hidden="true" className="h-3 w-3 shrink-0" />{row.invoice ? row.invoice.name : "Upload invoice"}</span><input aria-label={`Upload invoice for row ${row.sourceRow}`} type="file" accept=".pdf,.jpg,.jpeg,.png" className="block w-full min-w-0 rounded-md border border-input bg-background px-2 py-1.5 text-xs text-foreground file:mr-2 file:rounded file:border-0 file:bg-primary/10 file:px-2 file:py-1 file:text-xs file:font-semibold file:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" disabled={bulkSubmitting} onChange={(event) => void attachBulkInvoice(row.id, event.target)} /></label>}{!row.errors.length && <label className="mt-2 block space-y-1 text-[11px] font-medium">Invoice number<input aria-label={`Invoice number for row ${row.sourceRow}`} value={row.invoiceNumber} maxLength={25} disabled={bulkSubmitting} onChange={event => setBulkRows(current => current.map(item => item.id === row.id ? { ...item, invoiceNumber: event.target.value } : item))} className={field} placeholder="Actual invoice number" /></label>}{!row.errors.length && bulkQuoteError(row) && <p role="alert" className="mt-2 text-[11px] text-destructive">{bulkQuoteError(row)}</p>}{!row.errors.length && !row.courier && <p className="mt-2 text-[11px] text-muted-foreground">Select a courier to calculate the PSS price.</p>}{!row.errors.length && (!row.invoice || !row.invoiceNumber.trim() || row.invoiceNumber.trim().length > 25) && <p className="mt-2 text-[11px] text-muted-foreground">A valid invoice file and actual invoice number (up to 25 characters) are required.</p>}</div></div>)}</div></div>
        {editingBulkRow && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs" onClick={() => setEditingBulkRow(null)}><div className="w-full max-w-lg rounded-2xl border border-border bg-popover p-5 text-popover-foreground shadow-2xl" onClick={(event) => event.stopPropagation()}><div className="flex items-center justify-between"><div><h2 className="text-base font-semibold">Edit shipment row</h2><p className="mt-1 text-xs text-muted-foreground">Correct the row, then validate it again before assigning a courier.</p></div><button type="button" aria-label="Close row editor" onClick={() => setEditingBulkRow(null)} className="rounded-lg p-1.5 text-muted-foreground hover:bg-accent"><X className="h-4 w-4" /></button></div>{(() => { const row = bulkRows.find((item) => item.id === editingBulkRow); if (!row) return null; const setRow = (key: keyof BulkShipment, value: string) => setBulkRows((current) => current.map((item) => item.id === row.id ? { ...item, [key]: value } : item)); return <div className="mt-4 grid grid-cols-2 gap-3"><input aria-label="Bulk row origin address" className={field} placeholder="From" value={row.from} onChange={(event) => setRow("from", event.target.value)} /><input aria-label="Bulk row destination address" className={field} placeholder="To" value={row.to} onChange={(event) => setRow("to", event.target.value)} /><BulkPincodeField label="Origin PIN" value={row.originPincode} onChange={(value) => setRow("originPincode", value)} /><BulkPincodeField label="Destination PIN" value={row.destinationPincode} onChange={(value) => setRow("destinationPincode", value)} /><input aria-label="Bulk row product description" className={`${field} col-span-2`} placeholder="Description" value={row.description} onChange={(event) => setRow("description", event.target.value)} /><input aria-label="Bulk row weight in kilograms" className={field} placeholder="Weight (kg)" value={row.weight} onChange={(event) => setRow("weight", event.target.value)} /><input aria-label="Bulk row pieces or boxes" className={field} placeholder="Pieces" value={row.pieces} onChange={(event) => setRow("pieces", event.target.value)} /><div className="col-span-2 flex justify-end gap-2 border-t border-border pt-4"><button type="button" onClick={() => setEditingBulkRow(null)} className="rounded-lg border border-input px-3 py-2 text-xs font-semibold hover:bg-accent">Done editing</button></div></div>; })()}</div></div>}
        {bulkNotice && <p role="alert" className="text-xs text-destructive">{bulkNotice}</p>}
        <div className="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between"><p className="text-xs text-muted-foreground">{readyRows.length} valid shipment{readyRows.length === 1 ? "" : "s"} ready. Assign a courier, attach required invoices, and confirm the PSS debit before booking.</p><button type="button" onClick={() => void confirmBulkProduction()} disabled={bulkSubmitting || bulkQuoteLoading || readyRows.length === 0 || kycStatus?.approved !== true || readyRows.some(row => !bulkReady(row))} className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-sm hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"><Check className="h-4 w-4" /> {bulkSubmitting ? "Saving bulk bookings…" : "Confirm bulk bookings"}</button></div>
      </div>
    );
  }

  if (showReview) {
    return (
      <div className="w-full space-y-6 pb-10">
      {kycStatus && !kycStatus.approved && <div role="alert" className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm"><div><p className="font-semibold text-amber-900 dark:text-amber-100">Client verification is required before booking</p><p className="mt-1 text-xs text-amber-800 dark:text-amber-200">Complete the missing verification items in Profile &amp; Account, then return here to submit shipments.</p>{kycStatus.missing_fields.length > 0 && <p className="mt-1 text-xs text-amber-800 dark:text-amber-200">Missing: {kycStatus.missing_fields.join(", ")}</p>}</div><a href="/dashboard/profileAccountManagement" className="rounded-lg border border-amber-500/40 px-3 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-500/10 dark:text-amber-100">Open verification</a></div>}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div><button type="button" onClick={() => setShowReview(false)} disabled={singleSubmitting} className="mb-3 inline-flex items-center gap-1 text-xs font-semibold text-muted-foreground hover:text-foreground"><ChevronLeft className="h-3.5 w-3.5" /> Edit shipment</button><h1 className="text-2xl font-semibold tracking-tight">Confirm Delhivery B2B service</h1><p className="mt-1 text-sm text-muted-foreground">Your assigned PSS rate card will be applied at booking. Courier rates are never shown.</p></div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground"><ShieldCheck className="h-4 w-4 text-emerald-500" /> Production courier availability</div>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-xs"><div className="flex flex-wrap items-center gap-3 text-xs"><span className="font-semibold text-foreground">{pickup.city || "Pickup location"}</span><ArrowRight className="h-3.5 w-3.5 text-primary" /><span className="font-semibold text-foreground">{delivery.city || "Delivery location"}</span><span className="rounded-full bg-muted px-2.5 py-1 font-semibold text-muted-foreground">{shipmentDetails.description} · {shipmentDetails.weight} kg · {shipmentDetails.pieces} pc · ₹{shipmentDetails.value}</span><span className={`rounded-full px-2.5 py-1 font-semibold ${paymentMode === "COD" ? "bg-amber-500/10 text-amber-700 dark:text-amber-300" : "bg-muted text-muted-foreground"}`}>{paymentMode}{paymentMode === "COD" && ` · ₹${codAmount}`}</span>{Number(shipmentDetails.value) >= EWAY_THRESHOLD && <span className="rounded-full bg-emerald-500/10 px-2.5 py-1 font-semibold text-emerald-600">E-Way bill attached</span>}<span className="ml-auto rounded-full bg-emerald-500/10 px-2.5 py-1 font-semibold text-emerald-600">Documentation ready</span></div></div>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {couriers.map((courier) => {
            const isSelected = selectedCourier === courier.id;
            const degraded = courier.health === "degraded";
            const checking = courier.health === "pending";
            const courierQuote = courierQuotes[courier.id];
            return <button type="button" key={courier.id} disabled={singleSubmitting} onClick={() => { setSelectedCourier(courier.id); setWarehouseCheckNotice(""); }} className={`group rounded-xl border bg-card p-4 text-left shadow-xs transition hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-md ${isSelected ? "border-primary ring-4 ring-primary/10" : "border-border"}`}><div className="flex items-start justify-between gap-4"><div className="flex items-center gap-3"><span className={`flex h-10 w-10 items-center justify-center rounded-xl text-xs font-bold ${courier.accent}`}>{courier.name.slice(0, 2).toUpperCase()}</span><span><span className="block text-sm font-semibold text-foreground">{courier.name}</span><span className="mt-0.5 block text-xs text-muted-foreground">{courier.service}</span>{courier.accountName && <span className="mt-1 block text-[11px] text-muted-foreground">Account: {courier.accountName}</span>}{degraded && <span className="mt-1 block text-[11px] font-semibold text-amber-700 dark:text-amber-300">Degraded{courier.lastError ? ` · ${courier.lastError}` : ""}</span>}{checking && <span className="mt-1 block text-[11px] font-semibold text-sky-700 dark:text-sky-300">Provider check in progress</span>}{courierQuoteErrors[courier.id] && <span className="mt-1 block text-[11px] font-semibold text-destructive">{courierQuoteErrors[courier.id]}</span>}</span></div><div className="text-right"><span className="block text-lg font-semibold tracking-tight text-foreground">{courierQuote ? `₹${courierQuote.total.toLocaleString("en-IN", { minimumFractionDigits: 2 })}` : courierQuoteErrors[courier.id] ? "Rate unavailable" : "Calculating…"}</span>{courier.accountName && <span className="mt-1 block text-[11px] font-semibold text-emerald-600">Confidence {courier.confidence.toFixed(0)}%</span>}</div></div><div className="mt-4 flex items-center justify-between border-t border-border/70 pt-3 text-xs"><span className="text-muted-foreground">Estimated delivery <span className="font-medium text-foreground">{courier.eta || "Awaiting provider estimate"}</span></span><span className="font-semibold text-primary">{isSelected ? "Selected" : "Select courier"} <ArrowRight className="ml-1 inline h-3.5 w-3.5" /></span></div></button>;
          })}
        </div>
        {Object.values(courierQuotes).some((quote) => quote.pricing_matrix_fallback) && <p role="status" className="rounded-lg border border-amber-300/50 bg-amber-50 px-3 py-2 text-xs text-amber-900">One or more courier quotes use the Standard B2B matrix because an account-specific rate matrix is not configured. The displayed amount is not a courier-specific rate.</p>}
        <fieldset disabled={singleSubmitting} className="flex flex-wrap gap-3 rounded-xl border border-border p-3 text-xs"><legend>Delivery requirements</legend><label><input type="checkbox" checked={appointmentDelivery} onChange={e => setAppointmentDelivery(e.target.checked)} /> Appointment delivery</label><label>Delivery type <select className="rounded border border-input bg-background p-1" value={deliveryService} onChange={e => setDeliveryService(e.target.value)}><option value="">Normal</option><option value="csd_army">CSD / Army</option><option value="mall">Mall</option></select></label></fieldset>
        <div className="rounded-xl border border-border bg-card p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-sm font-semibold">Risk responsibility</p><p className="mt-1 text-xs text-muted-foreground">Owner Risk: higher of ₹50 or 0.1%. Carrier Risk: higher of ₹80 or 0.3% of invoice value.</p></div><div className="flex gap-2"><button type="button" disabled={singleSubmitting} onClick={() => setRiskType("owner")} className={`rounded-lg border px-3 py-2 text-xs font-semibold ${riskType === "owner" ? "border-primary bg-primary/5 text-primary" : "border-input text-muted-foreground"}`}>Owner Risk · ₹50 min / 0.1%</button><button type="button" disabled={singleSubmitting} onClick={() => setRiskType("carrier")} className={`rounded-lg border px-3 py-2 text-xs font-semibold ${riskType === "carrier" ? "border-primary bg-primary/5 text-primary" : "border-input text-muted-foreground"}`}>Carrier Risk · ₹80 min / 0.3%</button></div></div></div>
        <div className="rounded-xl border border-primary/20 bg-primary/5 p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-sm font-semibold">PSS booking amount</p><p className="mt-1 text-xs text-muted-foreground">This client-facing amount is charged only after Delhivery returns the LR/AWB. Courier cost is never displayed.</p></div>{reviewQuoteLoading ? <span className="text-xs font-semibold text-muted-foreground">Calculating…</span> : reviewQuote ? <span className="text-xl font-semibold">₹{reviewQuote.total.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</span> : <span className="text-xs font-semibold text-destructive">{reviewQuoteError || "Unavailable"}</span>}</div>{reviewQuote && <div className="mt-3 grid gap-2 border-t border-primary/10 pt-3 sm:grid-cols-2"><p className="text-xs text-muted-foreground">Chargeable weight <span className="font-semibold text-foreground">{reviewQuote.chargeableWeightKg} kg</span></p><p className="text-xs text-muted-foreground">Lane <span className="font-semibold text-foreground">{reviewQuote.lane}</span></p>{reviewQuote.lines.map((line) => <p key={line.code} className="text-xs text-muted-foreground">{line.label}{line.marker ?? ""} <span className="font-semibold text-foreground">₹{line.amount.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</span></p>)}</div>}</div>
         {selectedCourier && <div className="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between"><div className="space-y-1"><p className="text-xs text-muted-foreground">Pickup scheduling is handled separately after booking.</p>{bookingPhase !== "idle" && <p role="status" className="text-xs font-medium text-sky-700 dark:text-sky-300">{bookingPhase === "checking_warehouse" ? "Checking the current pickup warehouse status…" : bookingPhase === "validating" ? "Validating booking and PSS pricing…" : bookingPhase === "saving_documents" ? "Saving invoice documents…" : bookingPhase === "submitting" ? "Submitting to Delhivery…" : ""}</p>}{(bookingNotice || warehouseCheckNotice) && !singleCompleted && <div role="alert" className="text-xs font-medium text-destructive"><p>{warehouseCheckNotice || bookingNotice}</p>{warehouseCheckNotice && selectedSavedPickupId && <a href={warehouseManagementHref(selectedSavedPickupId)} target="_blank" rel="noopener" className="mt-1 inline-block underline">Open selected pickup warehouse (new tab)</a>}{bookingDiagnostic && <details className="mt-1 font-normal text-muted-foreground"><summary className="cursor-pointer font-semibold">More information</summary><p className="mt-1 break-words">{bookingDiagnostic.requestId && /^[A-Za-z0-9_-]{1,128}$/.test(bookingDiagnostic.requestId) ? `Support reference: ${bookingDiagnostic.requestId}` : "If this continues, share the error and attempt time with PSS support."}</p></details>}</div>}</div><button type="button" onClick={() => void confirmSingle()} disabled={singleSubmitting || !selectedSavedPickupId || reviewQuoteLoading || !reviewQuote} className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-sm hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"><Check className="h-4 w-4" /> {bookingPhase === "checking_warehouse" ? "Checking warehouse…" : singleSubmitting ? "Submitting booking…" : "Confirm booking"}</button></div>}


      </div>
    );
  }

  return (
    <div className="pss-page-enter w-full space-y-4 pb-10">

      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-1">{milestones.map((label, index) => { const step = index + 1; return <div key={label} className="flex min-w-max items-center gap-1"><span className={`grid h-6 w-6 place-items-center rounded-full text-[10px] font-bold ${step < milestoneStep ? "bg-emerald-500/10 text-emerald-600" : step === milestoneStep ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>{step < milestoneStep ? <Check className="h-3 w-3" /> : step}</span><span className={`text-[11px] font-semibold ${step === milestoneStep ? "text-primary" : step < milestoneStep ? "text-foreground" : "text-muted-foreground"}`}>{label}</span>{step < milestones.length && <span className={`mx-1 h-px w-5 ${step < milestoneStep ? "bg-emerald-500/50" : "bg-border"}`} />}</div>; })}</div>
        <div className="flex flex-wrap items-center justify-end gap-2 sm:ml-auto"><div className="flex items-center gap-2 text-xs text-muted-foreground"><ShieldCheck className="h-4 w-4 text-emerald-500" /> Documentation is required</div><button type="button" onClick={() => setBulkOpen(true)} className="inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground shadow-sm hover:bg-primary/90"><Upload className="h-3.5 w-3.5" /> Bulk upload</button></div>
      </div>

      <form onSubmit={submit} onChangeCapture={() => { pickupSelectionChanged.current = true; }} onPasteCapture={() => { pickupSelectionChanged.current = true; }} className="pss-booking-form space-y-4">
        {kycStatus?.approved !== true && <div role="alert" className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm"><div><p className="font-semibold text-amber-900 dark:text-amber-100">{kycStatus ? "Client verification is required before booking" : "Checking client verification"}</p><p className="mt-1 text-xs text-amber-800 dark:text-amber-200">{kycStatus ? "Finish the required verification items in Profile & Account. Booking stays disabled until PSS approves them." : "Booking is temporarily unavailable while the verification status loads."}</p>{kycStatus?.missing_fields?.length ? <p className="mt-1 text-xs text-amber-800 dark:text-amber-200">Missing: {kycStatus.missing_fields.join(", ")}</p> : null}</div>{kycStatus && <a href="/dashboard/profileAccountManagement" className="rounded-lg border border-amber-500/40 px-3 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-500/10 dark:text-amber-100">Open verification</a>}</div>}
        {savedAddressesError && <div role="alert" className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200"><div><p>Warehouses are unavailable right now. Booking is paused until a warehouse can be loaded.</p><p className="mt-1 text-[11px] opacity-80">{savedAddressesError}</p></div><button type="button" onClick={() => void loadWarehouses()} disabled={warehousesLoading} className="shrink-0 rounded-md border border-amber-500/40 px-2.5 py-1.5 font-semibold hover:bg-amber-500/10 disabled:opacity-50">{warehousesLoading ? "Retrying…" : "Retry warehouses"}</button></div>}
        {!warehousesLoading && !savedAddressesError && savedPickups.length === 0 && <div role="alert" className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200"><p className="font-semibold">No warehouse records are available</p><p className="mt-1">Add the pickup and delivery locations under Warehouses, then select them here. Delhivery verification status is shown on the warehouse record.</p></div>}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2"><PartyFieldsCompact title="Consignor" tone="bg-amber-500/10 text-amber-600" address={pickup} setAddress={setPickup} person={pickupPerson} setPerson={setPickupPerson} pinStatus={pickupPinStatus} onPincodeChange={(value) => void lookupPincode("pickup", value)} onAddressPaste={handleAddressPaste("pickup")} warehouses={warehouseOptions} selectedWarehouseId={selectedSavedPickupId} onSelectWarehouse={reuseSavedPickup} onSearchWarehouse={searchSavedAddresses} warehouseSearchLoading={savedPickupSearchLoading} onLoadMoreWarehouses={loadMoreSavedAddresses} warehousesHaveMore={savedAddressHasMore} warehousesLoadingMore={savedAddressLoadingMore} /><PartyFieldsCompact title="Consignee" tone="bg-emerald-500/10 text-emerald-600" address={delivery} setAddress={setDelivery} person={deliveryPerson} setPerson={setDeliveryPerson} pinStatus={deliveryPinStatus} onPincodeChange={(value) => void lookupPincode("delivery", value)} onAddressPaste={handleAddressPaste("delivery")} warehouses={warehouseOptions} selectedWarehouseId={selectedSavedConsigneeId} onSelectWarehouse={reuseSavedConsignee} onSearchWarehouse={searchSavedAddresses} warehouseSearchLoading={savedPickupSearchLoading} onLoadMoreWarehouses={loadMoreSavedAddresses} warehousesHaveMore={savedAddressHasMore} warehousesLoadingMore={savedAddressLoadingMore} /></div>

        <section className="rounded-xl border border-border bg-card p-4 shadow-xs">
          <div className="mb-4 flex items-center gap-2"><span className="flex h-7 w-7 items-center justify-center rounded-lg bg-violet-500/10 text-violet-600"><FileText className="h-3.5 w-3.5" /></span><div><h2 className="text-sm font-semibold">Shipment documentation</h2><p className="text-xs text-muted-foreground">A Delhivery B2B invoice is required. A Delivery Challan may be added as supplementary documentation.</p></div></div>
          <label className="mb-3 block space-y-1 text-xs font-semibold text-muted-foreground">Order ID <span className="font-normal">(optional)</span><input aria-label="Order ID" className={field} maxLength={80} placeholder="Enter customer order ID" value={orderId} onChange={(event) => setOrderId(event.target.value.slice(0, 80))} /><span className="block text-[11px] font-normal text-muted-foreground">If left blank, the invoice number will be used for the LR.</span></label>
           {<><button type="button" onClick={() => fileRef.current?.click()} className="flex w-full items-center justify-between rounded-xl border border-dashed border-primary/40 bg-primary/3 px-4 py-3 text-left hover:border-primary hover:bg-primary/5"><span className="flex items-center gap-3"><span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary"><Upload className="h-4 w-4" /></span><span><span className="block text-sm font-medium">{invoices.length ? `Add invoice files (${invoices.length} attached)` : "Choose invoice files"}</span><span className="block text-xs text-muted-foreground">PDF, JPG or PNG · max 10 MB each</span></span></span><ArrowRight className="h-4 w-4 text-muted-foreground" /></button><label className="mt-3 block space-y-1 text-xs font-semibold text-muted-foreground">Invoice number<input required aria-label="Invoice number" maxLength={25} className={field} placeholder="Enter invoice number" value={invoiceNumber} onChange={(event) => setInvoiceNumber(event.target.value.slice(0, 25))} /><span className="block text-[11px] font-normal text-muted-foreground">Delhivery accepts up to 25 characters.</span></label>{invoices.length > 0 && <div className="mt-2 space-y-1.5">{invoices.map((file, index) => <div key={`${file.name}-${index}`} className="flex items-center gap-2 rounded-lg border border-border/60 bg-muted/30 px-3 py-2 text-xs"><FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" /><span className="min-w-0 flex-1 truncate">{file.name}</span><button type="button" aria-label={`Remove ${file.name}`} onClick={() => removeInvoice(index)} className="text-muted-foreground hover:text-destructive">Remove</button></div>)}</div>}<div className="mt-3 border-t border-border/70 pt-3"><button type="button" onClick={() => setDcOpen(true)} className="rounded-lg border border-input px-3 py-2 text-xs font-semibold hover:bg-accent">Create supplementary Delivery Challan PDF</button><p className="mt-1 text-[11px] text-muted-foreground">Downloads a separate PDF. It does not replace the invoice or its number.</p></div></>}
           <input ref={fileRef} type="file" multiple accept=".pdf,.jpg,.jpeg,.png" className="hidden" onChange={(event) => { void addInvoiceFiles(Array.from(event.target.files || [])); event.currentTarget.value = ""; }} />
        </section>

        <section className="rounded-xl border border-border bg-card p-4 shadow-xs"><div className="mb-3 flex items-center gap-2"><span className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-500/10 text-sky-600"><Package className="h-3.5 w-3.5" /></span><h2 className="text-sm font-semibold">Shipment details</h2></div><div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"><label className="space-y-1 text-xs font-semibold text-muted-foreground">Product description<input required aria-label="Product description" className={field} placeholder="Product description" value={shipmentDetails.description} onChange={(event) => update(setShipmentDetails, "description", event.target.value)} /></label><label className="space-y-1 text-xs font-semibold text-muted-foreground">Weight (kg)<input required aria-label="Weight in kilograms" className={field} placeholder="Weight (kg)" type="number" min="0.1" step="0.1" value={shipmentDetails.weight} onChange={(event) => update(setShipmentDetails, "weight", event.target.value)} /></label><label className="space-y-1 text-xs font-semibold text-muted-foreground">Pieces / boxes<input required aria-label="Pieces or boxes" className={field} placeholder="Pieces / boxes" type="number" min="1" step="1" value={shipmentDetails.pieces} onChange={(event) => update(setShipmentDetails, "pieces", event.target.value)} /></label><label className="space-y-1 text-xs font-semibold text-muted-foreground">Shipment value (₹)<input required aria-label="Shipment value in rupees" className={field} placeholder="Shipment value (₹)" type="number" min="1" value={shipmentDetails.value} onChange={(event) => update(setShipmentDetails, "value", event.target.value)} /></label></div><div className="mt-4 rounded-lg border border-border/70 p-3"><div className="flex items-center justify-between gap-2"><div><p className="text-xs font-semibold">Shipment dimensions</p><p className="mt-1 text-[11px] text-muted-foreground">Add each matching box group. The box-count total must equal Pieces / boxes.</p></div><Ruler className="h-4 w-4 text-primary" /></div><div className="mt-3 grid grid-cols-4 gap-2 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground"><span>Length (cm)</span><span>Width (cm)</span><span>Height (cm)</span><span>Boxes</span></div><div className="mt-1 space-y-2">{boxDimensions.map((dimension, index) => <div key={index} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_32px] gap-2"><input required type="number" min="0.1" step="0.1" aria-label={`Box ${index + 1} length in centimetres`} placeholder="Length" value={dimension.length} onChange={(event) => setBoxDimensions((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, length: event.target.value } : item))} className={field} /><input required type="number" min="0.1" step="0.1" aria-label={`Box ${index + 1} width in centimetres`} placeholder="Width" value={dimension.width} onChange={(event) => setBoxDimensions((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, width: event.target.value } : item))} className={field} /><input required type="number" min="0.1" step="0.1" aria-label={`Box ${index + 1} height in centimetres`} placeholder="Height" value={dimension.height} onChange={(event) => setBoxDimensions((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, height: event.target.value } : item))} className={field} /><input required type="number" min="1" step="1" aria-label={`Box ${index + 1} count`} placeholder="Count" value={dimension.boxCount} onChange={(event) => setBoxDimensions((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, boxCount: event.target.value } : item))} className={field} /><button type="button" aria-label="Remove dimension row" disabled={boxDimensions.length === 1} onClick={() => setBoxDimensions((current) => current.filter((_, itemIndex) => itemIndex !== index))} className="rounded-lg border border-input text-muted-foreground hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40">×</button></div>)}</div><div className="mt-3 flex items-center justify-between"><button type="button" onClick={() => setBoxDimensions((current) => [...current, { length: "", width: "", height: "", boxCount: "" }])} className="rounded-lg border border-border px-3 py-2 text-xs font-semibold hover:bg-accent">Add dimension group</button><span className="text-[11px] text-muted-foreground">{boxDimensions.reduce((sum, item) => sum + (Number(item.boxCount) || 0), 0)} of {shipmentDetails.pieces || 0} boxes</span></div></div>{Number(shipmentDetails.value) >= EWAY_THRESHOLD && <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3"><div><p className="text-xs font-semibold text-amber-800 dark:text-amber-200">E-Way bill required</p><p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">Required for shipment values at or above ₹50,000, regardless of invoice or DC.</p></div><label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-amber-500/30 bg-background px-3 py-2 text-xs font-semibold text-foreground hover:bg-accent"><Upload className="h-3.5 w-3.5 text-primary" />{ewayBill ? ewayBill.name : "Upload E-Way bill"}<input type="file" required accept=".pdf,.jpg,.jpeg,.png" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; if (file && isAllowedDocument(file)) setEwayBill(file); else if (file) setNotice("E-Way bill must be a PDF, JPG, or PNG up to 10 MB"); }} /></label></div>}{Number(shipmentDetails.value) >= EWAY_THRESHOLD && <label htmlFor="eway-bill-number" className="mt-3 block space-y-1 text-xs font-semibold text-muted-foreground">E-Way bill number<input id="eway-bill-number" required aria-label="E-Way bill number, 12 digits" className={field} inputMode="numeric" maxLength={12} pattern="\d{12}" placeholder="12 digits" value={ewayBillNumber} onChange={(event) => setEwayBillNumber(event.target.value.replace(/\D/g, "").slice(0, 12))} /></label>}{Number(shipmentDetails.value) > 0 && Number(shipmentDetails.value) < EWAY_THRESHOLD && <p className="mt-2 text-[11px] text-muted-foreground">E-Way bill is not required below ₹50,000.</p>}<div className="mt-3 flex flex-wrap items-center gap-2"><span className="text-xs font-semibold text-muted-foreground">Payment</span><button type="button" onClick={() => { setPaymentMode("Prepaid"); setCodAmount(""); }} className={`rounded-lg border px-3 py-2 text-xs font-semibold ${paymentMode === "Prepaid" ? "border-primary bg-primary/5 text-primary" : "border-input text-muted-foreground"}`}>Prepaid</button><button type="button" onClick={() => setPaymentMode("COD")} className={`rounded-lg border px-3 py-2 text-xs font-semibold ${paymentMode === "COD" ? "border-primary bg-primary/5 text-primary" : "border-input text-muted-foreground"}`}>COD</button>{paymentMode === "COD" && <label className="ml-0 w-44 space-y-1 text-xs font-semibold text-muted-foreground">COD amount (₹)<input required aria-label="Cash on delivery amount in rupees" className={`${field} ml-0`} placeholder="Amount to collect (₹)" type="number" min="1" value={codAmount} onChange={(event) => setCodAmount(event.target.value)} /></label>}</div></section>
        <div className="flex flex-col gap-3 border-t border-border/70 pt-5 sm:flex-row sm:items-center sm:justify-between"><p className="min-w-0 flex-1 text-xs text-muted-foreground">{kycStatus?.approved === true ? selectedSavedPickupId && selectedSavedConsigneeId ? "You can review the booking before it is dispatched." : "Choose or search for both warehouses before reviewing." : kycStatus ? "Booking is locked until PSS approves the Client verification." : "Booking is locked while verification status loads."}</p><button type="submit" disabled={kycStatus?.approved !== true} className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-sm transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"><Check className="h-4 w-4" /> {kycStatus ? "Continue to review" : "Checking verification…"}</button></div>
        {notice && <p role="status" className="text-right text-xs font-medium text-primary">{notice}</p>}
      </form>

      {pendingDelete && <div className="fixed inset-0 z-60 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm" onClick={() => setPendingDelete(null)}><div role="dialog" aria-modal="true" aria-labelledby="delete-saved-title" className="w-full max-w-sm rounded-2xl border border-border bg-popover p-5 text-popover-foreground shadow-2xl" onClick={(event) => event.stopPropagation()}><div className="flex items-start gap-3"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-destructive/10 text-destructive"><TriangleAlert className="h-4 w-4" /></span><div><h2 id="delete-saved-title" className="text-sm font-semibold">Delete saved {pendingDelete} address?</h2><p className="mt-1 text-xs leading-5 text-muted-foreground">This removes the saved shortcut permanently. Your current form fields will not be changed.</p></div></div><div className="mt-5 flex justify-end gap-2"><button type="button" onClick={() => setPendingDelete(null)} className="rounded-lg border border-input px-3 py-2 text-xs font-semibold hover:bg-accent">Cancel</button><button type="button" onClick={confirmDelete} className="rounded-lg bg-destructive px-3 py-2 text-xs font-semibold text-destructive-foreground hover:bg-destructive/90">Delete address</button></div></div></div>}
      {bulkOpen && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs" onClick={() => setBulkOpen(false)}><div className="w-full max-w-2xl rounded-2xl border border-border bg-popover p-5 text-popover-foreground shadow-2xl" onClick={(event) => event.stopPropagation()}><div className="flex items-start justify-between"><div><div className="mb-1 flex items-center gap-2"><Upload className="h-4 w-4 text-primary" /><h2 className="text-base font-semibold">Bulk shipment upload</h2></div><p className="text-xs text-muted-foreground">Upload one shipment per row. Valid rows are saved after review.</p></div><button type="button" aria-label="Close bulk upload" onClick={() => setBulkOpen(false)} className="rounded-lg p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"><X className="h-4 w-4" /></button></div><div className="mt-5 rounded-xl border border-dashed border-primary/40 bg-primary/3 p-5 text-center"><input ref={bulkFileRef} type="file" accept=".csv,.xlsx" className="hidden" onChange={(event) => { fileValidationVersion.current++; setValidatingBulkFile(false); setBulkFile(event.target.files?.[0] || null); event.target.value = ""; bulkInvoiceVersion.current.clear(); setBulkRows([]); setBulkBatchId(""); setBulkFileHash(""); setBulkQuoteRevision(""); setBulkAssignCourier(""); setBulkNotice(""); }} /><button type="button" onClick={() => bulkFileRef.current?.click()} className="inline-flex items-center gap-2 rounded-lg border border-input bg-background px-3 py-2 text-xs font-semibold hover:bg-accent"><FileText className="h-3.5 w-3.5 text-primary" />{bulkFile ? bulkFile.name : "Choose CSV or XLSX"}</button><p className="mt-2 text-[11px] text-muted-foreground">Required: addresses, city/state/PIN, contacts, description, weight, pieces, invoice status and payment mode. Optional box_groups: length x width x height x boxes, separated by semicolons (e.g. 10x10x10x2;20x30x40x1). Enter invoice_number in the file or review.</p></div><div className="mt-4 flex flex-wrap items-center justify-between gap-2"><button type="button" onClick={downloadBulkTemplate} className="inline-flex items-center gap-2 text-xs font-semibold text-primary hover:underline"><Download className="h-3.5 w-3.5" /> Download template</button><button type="button" onClick={parseBulkFile} disabled={validatingBulkFile} className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-3.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90"><Upload className="h-3.5 w-3.5" /> {validatingBulkFile ? "Validating…" : "Validate file"}</button></div>{bulkNotice && <p className="mt-3 text-xs font-medium text-primary">{bulkNotice}</p>}{bulkRows.length > 0 && <div className="mt-4 rounded-xl border border-border bg-muted/30 p-3"><div className="flex items-center justify-between text-xs"><span><span className="font-semibold text-foreground">{bulkRows.length}</span> shipment rows detected</span><span className="text-destructive">{bulkRows.filter((row) => row.errors.length).length} failed</span></div><div className="mt-3 flex justify-end"><button type="button" onClick={() => { setBulkOpen(false); setShowBulkReview(true); }} className="rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90">Review shipments <ArrowRight className="ml-1 inline h-3.5 w-3.5" /></button></div></div>}</div></div>}

      {dcOpen && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs" onClick={() => setDcOpen(false)}><div className="w-full max-w-lg rounded-2xl border border-border bg-popover p-5 text-popover-foreground shadow-2xl" onClick={(e) => e.stopPropagation()}><div className="mb-5 flex items-start justify-between"><div><div className="mb-1 flex items-center gap-2"><FileText className="h-4 w-4 text-primary" /><h2 className="text-base font-semibold">Create Delivery Challan</h2></div><p className="text-xs text-muted-foreground">Download a supplementary document. Delhivery B2B still requires the invoice and invoice number.</p></div><button type="button" aria-label="Close" onClick={() => setDcOpen(false)} className="rounded-lg p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"><X className="h-4 w-4" /></button></div><div className="grid max-h-[65vh] grid-cols-2 gap-3 overflow-y-auto pr-1"><label className="grid gap-1 text-xs font-semibold text-muted-foreground">Challan number<input id="dc-number" required className={field} placeholder="Challan number" value={dc.number} onChange={(e) => update(setDc, "number", e.target.value)} /></label><label className="grid gap-1 text-xs font-semibold text-muted-foreground">Challan date<input id="dc-date" required className={field} type="date" value={dc.date} onChange={(e) => update(setDc, "date", e.target.value)} /></label><label className="col-span-2 grid gap-1 text-xs font-semibold text-muted-foreground">Seller / consignor name<input id="dc-seller" required className={field} placeholder="Seller / consignor name" value={dc.seller} onChange={(e) => update(setDc, "seller", e.target.value)} /></label><label className="col-span-2 grid gap-1 text-xs font-semibold text-muted-foreground">Buyer / consignee name<input id="dc-buyer" required className={field} placeholder="Buyer / consignee name" value={dc.buyer} onChange={(e) => update(setDc, "buyer", e.target.value)} /></label><label className="grid gap-1 text-xs font-semibold text-muted-foreground">Shipment value (₹)<input id="dc-value" required className={field} placeholder="Shipment value (₹)" type="number" value={dc.value} onChange={(e) => update(setDc, "value", e.target.value)} /></label><label className="grid gap-1 text-xs font-semibold text-muted-foreground">Reason for transport<input id="dc-reason" required className={field} placeholder="Reason for transport" value={dc.reason} onChange={(e) => update(setDc, "reason", e.target.value)} /></label></div><div className="mt-5 flex justify-end gap-2 border-t border-border pt-4"><button type="button" onClick={() => setDcOpen(false)} className="rounded-lg border border-input px-3 py-2 text-xs font-semibold hover:bg-accent">Cancel</button><button type="button" onClick={downloadDc} className="inline-flex items-center gap-2 rounded-lg bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90"><Download className="h-3.5 w-3.5" /> Save & download DC</button></div></div></div>}
      {invoicePromptOpen && <div className="fixed inset-0 z-60 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm" role="presentation"><div role="dialog" aria-modal="true" aria-labelledby="invoice-required-title" className="w-full max-w-md rounded-2xl border border-border bg-popover p-5 text-popover-foreground shadow-2xl"><div className="flex items-start gap-3"><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><FileText className="h-5 w-5" /></span><div><h2 id="invoice-required-title" className="text-base font-semibold">Invoice required before review</h2><p className="mt-1 text-sm leading-5 text-muted-foreground">Delhivery B2B requires an invoice for this shipment. This booking is paused here; upload the invoice when ready and the form will remain open.</p></div></div><div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><button type="button" onClick={() => setInvoicePromptOpen(false)} className="rounded-lg border border-input px-3 py-2 text-xs font-semibold hover:bg-accent">Keep editing</button><button type="button" onClick={() => fileRef.current?.click()} className="inline-flex items-center justify-center gap-2 rounded-lg bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground hover:bg-primary/90"><Upload className="h-3.5 w-3.5" /> Upload invoice</button></div></div></div>}
      {toast && <ConfirmationToast message={toast.message} tone={toast.tone} onClose={() => setToast(null)} />}
    </div>
  );
}
