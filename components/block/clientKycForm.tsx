"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, FileText, LockKeyhole, Phone, ShieldCheck, Upload } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { clearClientVerificationCache } from "@/lib/client-verification-cache";
import { SkeletonFormSection } from "@/components/ui/skeleton";

type KycStatus = "not_started" | "draft" | "submitted" | "under_review" | "needs_changes" | "approved" | "rejected" | "suspended";
type KycProfile = { client_id: string; status: KycStatus; gst_number: string | null; pan_number: string | null; aadhaar_number: string | null; mobile_number: string | null; phone_verified_at: string | null; review_notes: string | null };
type DocumentRow = { document_type: "aadhaar" | "gst" | "pan" | "other"; original_filename: string; status: string };

const inputClass = "h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary focus:ring-4 focus:ring-primary/10";
const requiredDocuments = ["aadhaar", "gst", "pan"] as const;
const documentLabel = (type: string) => type === "aadhaar" ? "Aadhaar" : type.toUpperCase();
const mobileOtpPlaceholder = true;
const canEditKycStatus = (status: KycStatus | undefined) => status === "not_started" || status === "draft" || status === "needs_changes" || status === "rejected";
const profileColumns = "client_id,status,gst_number,pan_number,aadhaar_number,mobile_number,phone_verified_at,review_notes";

export default function ClientKycForm() {
  const supabase = useMemo(() => createClient(), []);
  const [profile, setProfile] = useState<KycProfile | null>(null);
  const [documents, setDocuments] = useState<DocumentRow[]>([]);
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [files, setFiles] = useState<Record<string, File | null>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const loadGeneration = useRef(0);
  const loadedIdentity = useRef<{ actor: string; clientId: string } | null>(null);
  const mutationLock = useRef(false);
  const changedAccount = "Your account changed. Reopen KYC before continuing.";

  // Match the ordering in replace_client_kyc_document and submit_client_kyc.
  const currentMembership = (actor: string) => supabase.from("client_memberships").select("client_id").eq("user_id", actor).eq("membership_status", "active").order("is_primary", { ascending: false, nullsFirst: false }).order("assigned_at", { ascending: true }).limit(1).maybeSingle();

  const load = async () => {
    const request = ++loadGeneration.current;
    loadedIdentity.current = null;
    setLoading(true); setError("");
    let failure = "KYC details could not be loaded. Check your connection and retry.";
    try {
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      if (!user || userError) { failure = "Your session has expired. Please sign in again."; throw new Error(failure); }
      const { data: membership, error: membershipError } = await currentMembership(user.id);
      if (membershipError) throw new Error(failure);
      if (!membership?.client_id) {
        failure = "An active client assignment is required for KYC."; throw new Error(failure);
      }
      const clientId = membership.client_id;
      const [{ data: nextProfile, error: profileError }, { data: nextDocuments, error: documentError }] = await Promise.all([
        supabase.from("client_kyc_profiles").select(profileColumns).eq("client_id", clientId).maybeSingle(),
        supabase.from("client_kyc_documents").select("document_type,original_filename,status").eq("client_id", clientId),
      ]);
      if (profileError || documentError || !Array.isArray(nextDocuments)) throw new Error(failure);
      let resolvedProfile = nextProfile as KycProfile | null;
      if ((await supabase.auth.getUser()).data.user?.id !== user.id || request !== loadGeneration.current) { failure = changedAccount; throw new Error(failure); }
      if (!resolvedProfile) {
        const created = await supabase.from("client_kyc_profiles").insert({ client_id: clientId, status: "draft" }).select(profileColumns).single();
        if (created.error) throw new Error(failure);
        resolvedProfile = created.data as KycProfile;
      }
      if (resolvedProfile?.client_id !== clientId) throw new Error(failure);
      if ((await supabase.auth.getUser()).data.user?.id !== user.id || request !== loadGeneration.current) { failure = changedAccount; throw new Error(failure); }
      loadedIdentity.current = { actor: user.id, clientId };
      setProfile(resolvedProfile);
      setPhone(resolvedProfile.mobile_number ?? "");
      setDocuments(nextDocuments as DocumentRow[]);
      setFiles({});
    } catch {
      if (request !== loadGeneration.current) return;
      loadedIdentity.current = null;
      setProfile(null); setPhone(""); setDocuments([]); setFiles({}); setOtp(""); setOtpSent(false);
      setError(failure);
    } finally {
      if (request === loadGeneration.current) setLoading(false);
    }
  };

  // The initial load synchronizes the form with the authenticated Supabase session.
  // eslint-disable-next-line react-hooks/set-state-in-effect, react-hooks/exhaustive-deps
  useEffect(() => {
    void load();
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      const identity = loadedIdentity.current;
      if (identity && session?.user.id !== identity.actor) {
        loadGeneration.current++;
        loadedIdentity.current = null;
        setProfile(null); setDocuments([]); setFiles({}); setPhone(""); setOtp(""); setOtpSent(false); setLoading(false); setError(changedAccount);
      }
    });
    return () => { loadGeneration.current++; loadedIdentity.current = null; subscription.unsubscribe(); };
  }, []);

  const runMutation = async (fallback: string, action: (checkIdentity: () => Promise<void>) => Promise<void>) => {
    if (mutationLock.current || !profile || !canEditKycStatus(profile.status)) return;
    const expected = loadedIdentity.current;
    if (!expected || expected.clientId !== profile.client_id) { setError(changedAccount); return; }
    mutationLock.current = true;
    setSaving(true); setError(""); setNotice("");
    const checkIdentity = async () => {
      const { data: { user }, error } = await supabase.auth.getUser();
      if (error || user?.id !== expected.actor || loadedIdentity.current?.actor !== expected.actor || loadedIdentity.current.clientId !== expected.clientId) throw new Error(changedAccount);
      const { data: member, error: memberError } = await currentMembership(expected.actor);
      if (memberError || member?.client_id !== expected.clientId) throw new Error(changedAccount);
    };
    try {
      await checkIdentity();
      await action(checkIdentity);
    } catch (caught) {
      await load();
      setError(caught instanceof Error && caught.message === changedAccount ? changedAccount : fallback);
    } finally {
      mutationLock.current = false;
      setSaving(false);
    }
  };

  const updateFields = async (fields: Partial<Pick<KycProfile, "gst_number" | "pan_number" | "aadhaar_number">>) => {
    if (!profile || !canEditKycStatus(profile.status)) return;
    await runMutation("KYC details could not be confirmed. Review the latest KYC status before retrying.", async (checkIdentity) => {
      const { data: saved, error: updateError } = await supabase.from("client_kyc_profiles").update(fields).eq("client_id", profile.client_id).select(profileColumns).maybeSingle();
      if (updateError || !saved || saved.client_id !== profile.client_id) throw new Error("Unconfirmed profile");
      await checkIdentity();
      clearClientVerificationCache(); setProfile(saved as KycProfile); setNotice("KYC details saved.");
    });
  };

  const sendOtp = async () => {
    const normalized = phone.replace(/[^0-9+]/g, "");
    if (!/^\+?[0-9]{10,15}$/.test(normalized)) { setError("Enter an active mobile number with 10 to 15 digits."); return; }
    if (!profile || !canEditKycStatus(profile.status)) { setError("KYC is locked or still loading. Ask Super Admin to request changes if necessary."); return; }
    await runMutation("The mobile number could not be confirmed. Review the latest KYC status before retrying.", async (checkIdentity) => {
      if (mobileOtpPlaceholder) {
        const { data: saved, error: mobileError } = await supabase.from("client_kyc_profiles").update({ mobile_number: normalized }).eq("client_id", profile.client_id).select(profileColumns).maybeSingle();
        if (mobileError || !saved || saved.client_id !== profile.client_id) throw new Error("Unconfirmed mobile");
        await checkIdentity();
        clearClientVerificationCache();
        setProfile(saved as KycProfile);
        setOtpSent(true); setNotice("Mobile OTP is temporarily a placeholder. SMS verification will be enabled after the provider is configured."); return;
      }
      const { error: updateError } = await supabase.auth.updateUser({ phone: normalized });
      if (updateError) throw updateError;
      await checkIdentity();
      setOtpSent(true); setNotice("OTP sent to the mobile number. Enter it to verify.");
    });
  };

  const verifyOtp = async () => {
    if (!profile || !canEditKycStatus(profile.status)) return;
    if (mobileOtpPlaceholder) { setError("Mobile OTP verification is not enabled yet. No verification was recorded."); return; }
    await runMutation("The mobile verification could not be confirmed. Review KYC before retrying.", async (checkIdentity) => {
      const normalized = phone.replace(/[^0-9+]/g, "");
      const { error: verifyError } = await supabase.auth.verifyOtp({ phone: normalized, token: otp.trim(), type: "phone_change" });
      if (verifyError) throw verifyError;
      await checkIdentity();
      const { error: markError } = await supabase.rpc("mark_client_phone_verified");
      if (markError) throw markError;
      await checkIdentity();
      setOtpSent(false); setOtp(""); setNotice("Mobile number verified successfully."); await load();
    });
  };

  const uploadDocument = async (type: typeof requiredDocuments[number], file: File | null) => {
    if (!profile || !file || !canEditKycStatus(profile.status) || mutationLock.current) return;
    if (!file.size || !['application/pdf', 'image/jpeg', 'image/png'].includes(file.type) || file.size > 10 * 1024 * 1024) { setError("Upload a non-empty PDF, JPG, or PNG file up to 10 MB."); return; }
    await runMutation("The document record could not be confirmed. Check the latest document list before retrying.", async (checkIdentity) => {
      const extension = file.name.split(".").pop()?.toLowerCase() || "bin";
      const path = `${profile.client_id}/${type}/${crypto.randomUUID()}.${extension}`;
      const upload = await supabase.storage.from("client-kyc-documents").upload(path, file, { contentType: file.type, upsert: false });
      if (upload.error) { setError("The document could not be uploaded. Check the file and retry."); return; }
      // If the actor changed, never write metadata or delete a private object
      // under the new session. An uncertain or unlinked object is reviewed
      // separately; this form must not erase a potentially saved document.
      await checkIdentity();
      const { data: stored, error: rowError } = await supabase.rpc("replace_client_kyc_document", { p_document_type: type, p_object_path: path, p_original_filename: file.name, p_content_type: file.type });
      if (rowError || !stored || stored.client_id !== profile.client_id || stored.document_type !== type || stored.object_path !== path || stored.status !== "submitted") throw new Error("Unconfirmed document");
      await checkIdentity();
      clearClientVerificationCache();
      setFiles((current) => ({ ...current, [type]: file })); setNotice(`${documentLabel(type)} document uploaded.`); await load();
    });
  };

  const submit = async () => {
    if (!profile || !canEditKycStatus(profile.status) || saving || !complete || mutationLock.current) return;
    await runMutation("KYC submission could not be confirmed. Check the latest status before retrying.", async (checkIdentity) => {
      const { data, error: submitError } = await supabase.rpc("submit_client_kyc");
      if (submitError || !data || data.client_id !== profile.client_id || data.status !== "submitted") throw new Error("Unconfirmed submission");
      await checkIdentity();
      clearClientVerificationCache();
      setProfile(data as KycProfile); setNotice("KYC request submitted to Super Admin for review.");
    });
  };

  const documentFor = (type: string) => documents.find((document) => document.document_type === type);
  const hasDocument = (type: string) => { const doc = documentFor(type); return Boolean(doc && ["submitted", "approved"].includes(doc.status)); };
  const mobileComplete = mobileOtpPlaceholder ? Boolean(profile?.mobile_number) : Boolean(profile?.phone_verified_at);
  const complete = Boolean(profile?.gst_number && profile.pan_number && profile.aadhaar_number && mobileComplete && requiredDocuments.every(hasDocument));
  const status = profile?.status ?? "not_started";
  const editable = Boolean(profile && canEditKycStatus(profile.status));

  if (loading) return <section className="rounded-xl border border-border bg-card p-5" role="status" aria-label="Loading KYC requirements" aria-busy="true"><SkeletonFormSection fields={4} /><SkeletonFormSection className="mt-5" fields={3} /></section>;
  return <section className="rounded-xl border border-border bg-card shadow-xs">
    <div className="border-b border-border/70 px-4 py-4 sm:px-5"><div className="flex items-start justify-between gap-3"><div><h2 className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck className="h-4 w-4 text-primary" />Mandatory KYC for shipment booking</h2><p className="mt-1 text-xs leading-5 text-muted-foreground">{mobileOtpPlaceholder ? "Aadhaar, GST, PAN, and a mobile number are required before you can start booking. Mobile OTP is currently a placeholder." : "Aadhaar, GST, PAN, and an OTP-verified mobile number are required before you can start booking."}</p></div><span className="rounded-full bg-primary/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-primary">{status.replaceAll("_", " ")}</span></div></div>
    <div className="space-y-5 p-4 sm:p-5">
      {notice && <div role="status" className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3 py-2 text-xs text-emerald-700">{notice}</div>}
      {error && <div role="alert" className="rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive">{error}{!profile && <button type="button" className="ml-2 font-semibold underline" onClick={() => void load()}>Retry KYC</button>}</div>}
      {profile?.review_notes && <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs text-amber-800">Super Admin note: {profile.review_notes}</div>}
      {!editable && profile && <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">KYC is read-only while approved, submitted, under review or suspended. Ask Super Admin to request changes before updating identity or documents.</p>}
      <div className="grid gap-4 sm:grid-cols-3"><label className="block"><span className="mb-1.5 block text-[11px] font-semibold text-muted-foreground">GST number *</span><input className={inputClass} disabled={!editable || saving} value={profile?.gst_number ?? ""} onChange={(event) => setProfile((current) => current ? { ...current, gst_number: event.target.value.toUpperCase() } : current)} onBlur={() => void updateFields({ gst_number: profile?.gst_number ?? "" })} placeholder="15-character GSTIN" /></label><label className="block"><span className="mb-1.5 block text-[11px] font-semibold text-muted-foreground">PAN number *</span><input className={inputClass} disabled={!editable || saving} value={profile?.pan_number ?? ""} onChange={(event) => setProfile((current) => current ? { ...current, pan_number: event.target.value.toUpperCase() } : current)} onBlur={() => void updateFields({ pan_number: profile?.pan_number ?? "" })} placeholder="10-character PAN" /></label><label className="block"><span className="mb-1.5 block text-[11px] font-semibold text-muted-foreground">Aadhaar number *</span><input className={inputClass} disabled={!editable || saving} inputMode="numeric" maxLength={12} value={profile?.aadhaar_number ?? ""} onChange={(event) => setProfile((current) => current ? { ...current, aadhaar_number: event.target.value.replace(/\D/g, "").slice(0, 12) } : current)} onBlur={() => void updateFields({ aadhaar_number: profile?.aadhaar_number ?? "" })} placeholder="12-digit Aadhaar number" /></label></div>
      <div className="rounded-xl border border-border/70 p-4"><div className="flex items-center gap-2 text-xs font-semibold"><Phone className="h-4 w-4 text-primary" />{mobileOtpPlaceholder ? "Mobile number" : "Active mobile number and OTP verification"}</div>{mobileOtpPlaceholder && <p className="mt-2 rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs text-amber-800">Mobile OTP is currently a placeholder. It does not send an SMS or mark the number as verified.</p>}<div className="mt-3 flex flex-col gap-2 sm:flex-row"><input className={inputClass} value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+91XXXXXXXXXX" disabled={!editable || saving || Boolean(profile?.phone_verified_at)} /><button type="button" onClick={() => void sendOtp()} disabled={!editable || saving || Boolean(profile?.phone_verified_at)} className="h-10 shrink-0 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground disabled:opacity-50">{mobileOtpPlaceholder ? "Save mobile number" : saving ? "Sending…" : "Send OTP"}</button></div>{otpSent && (mobileOtpPlaceholder ? <p className="mt-3 flex items-center gap-1.5 text-xs text-amber-800"><Check className="h-3.5 w-3.5" />Mobile number saved. OTP verification is not required in placeholder mode.</p> : <div className="mt-3 flex flex-col gap-2 sm:flex-row"><input className={inputClass} value={otp} onChange={(event) => setOtp(event.target.value)} placeholder="Enter OTP" inputMode="numeric" /><button type="button" onClick={() => void verifyOtp()} disabled={!editable || saving || !otp.trim()} className="h-10 shrink-0 rounded-lg border border-primary px-3 text-xs font-semibold text-primary disabled:opacity-50">Verify mobile</button></div>)}{profile?.phone_verified_at && <p className="mt-2 flex items-center gap-1.5 text-xs text-emerald-700"><Check className="h-3.5 w-3.5" />Mobile number verified</p>}</div>
      <div className="grid gap-3 sm:grid-cols-3">{requiredDocuments.map((type) => {
        const persistedDocument = documentFor(type);
        const fileName = files[type]?.name ?? persistedDocument?.original_filename;
        return <div key={type} className={`rounded-xl border border-border/70 p-4 ${fileName ? "bg-emerald-500/[0.03]" : "hover:border-primary/50"}`}>
          <span className="flex items-center gap-2 text-xs font-semibold"><FileText className="h-4 w-4 text-primary" />{documentLabel(type)} document *</span>
          {fileName ? <>
            <div className="mt-3 flex items-start gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-2.5 text-emerald-700">
              <Check className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="min-w-0">
                <p className="text-[11px] font-semibold">Uploaded</p>
                <p className="mt-0.5 truncate text-[11px]" title={fileName}>{fileName}</p>
              </div>
            </div>
            <label className={editable ? "mt-2 inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-semibold text-primary hover:underline" : "mt-2 inline-flex text-[11px] text-muted-foreground"}>{editable ? "Replace document" : "Document locked"}<input type="file" disabled={!editable || saving} accept="application/pdf,image/jpeg,image/png" className="sr-only" onClick={(event) => { event.currentTarget.value = ""; }} onChange={(event) => void uploadDocument(type, event.target.files?.[0] ?? null)} /></label>
          </> : <>
            <span className="mt-1 block truncate text-[11px] text-muted-foreground">PDF, JPG, or PNG up to 10 MB</span>
            <label className={editable ? "mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-input px-2.5 py-1.5 text-[11px] font-semibold hover:border-primary/50" : "mt-3 inline-flex text-[11px] text-muted-foreground"}><Upload className="h-3.5 w-3.5" />{editable ? "Upload" : "Contact Super Admin"}<input type="file" disabled={!editable || saving} accept="application/pdf,image/jpeg,image/png" className="sr-only" onClick={(event) => { event.currentTarget.value = ""; }} onChange={(event) => void uploadDocument(type, event.target.files?.[0] ?? null)} /></label>
          </>}
        </div>;
      })}</div>
      <div className="flex items-start gap-2 rounded-lg bg-muted/40 px-3 py-3 text-xs leading-5 text-muted-foreground"><LockKeyhole className="mt-0.5 h-4 w-4 shrink-0 text-primary" />Documents are stored in a private secure area and reviewed only for KYC authorization.</div>
      <div className="flex flex-col gap-3 border-t border-border/70 pt-4 sm:flex-row sm:items-center sm:justify-between"><p className="text-xs text-muted-foreground">{status === "approved" ? "KYC approved. Shipment booking is enabled." : "Submit only after all mandatory details and documents are complete."}</p><button type="button" onClick={() => void submit()} disabled={saving || !complete || !editable} className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"><ShieldCheck className="h-4 w-4" />{status === "approved" ? "KYC approved" : status === "under_review" || status === "submitted" ? "Awaiting review" : status === "suspended" ? "KYC suspended" : "Submit KYC for review"}</button></div>
    </div>
  </section>;
}
