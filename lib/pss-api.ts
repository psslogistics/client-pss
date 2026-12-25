import { createClient } from "@/lib/supabase/client";

const GET_CACHE_TTL_MS = 15_000;
const READ_TIMEOUT_MS = 15_000;
const MUTATION_TIMEOUT_MS = 45_000;
const FILE_TIMEOUT_MS = 45_000;
const LABEL_TIMEOUT_MS = 45_000;
// Keep authenticated reads in short-lived, bounded memory only. Never leave
// dashboard, finance, shipment or report payloads in browser storage.
const MAX_CACHE_ENTRIES = 64;
const MAX_CACHE_BYTES = 2_000_000;
const MAX_CACHE_ENTRY_BYTES = 250_000;
const getCache = new Map<string, { expiresAt: number; value: unknown; bytes: number }>();
let cacheBytes = 0;
let activeActor: string | null = null;
let actorGeneration = 0;
const evictCache = (key: string) => {
  const entry = getCache.get(key);
  if (entry) cacheBytes -= entry.bytes;
  getCache.delete(key);
};
const cacheRead = (key: string, value: unknown) => {
  const now = Date.now();
  for (const [entryKey, entry] of getCache) if (entry.expiresAt <= now) evictCache(entryKey);
  // JSON is the decoded response format. UTF-8 sizing conservatively bounds
  // large, arbitrary search/report data rather than counting entries alone.
  const bytes = new TextEncoder().encode(JSON.stringify(value)).byteLength;
  if (bytes > MAX_CACHE_ENTRY_BYTES) return;
  evictCache(key);
  while (getCache.size >= MAX_CACHE_ENTRIES || cacheBytes + bytes > MAX_CACHE_BYTES) {
    const oldest = getCache.keys().next().value;
    if (!oldest) break;
    evictCache(oldest);
  }
  getCache.set(key, { expiresAt: now + GET_CACHE_TTL_MS, value, bytes });
  cacheBytes += bytes;
};
const getInFlight = new Map<string, Promise<unknown>>();
let authExpiryInFlight: Promise<void> | null = null;
let readCacheGeneration = 0;
const DATA_SYNC_EVENT = "pss-data-invalidated";
const DATA_SYNC_STORAGE_KEY = "pss-data-invalidated-at";
let dataSyncChannel: BroadcastChannel | null = null;
let dataSyncInitialized = false;

const clearReadCaches = () => {
  ++readCacheGeneration;
  getCache.clear();
  cacheBytes = 0;
  getInFlight.clear();
  if (typeof window !== "undefined") {
    try {
      for (let index = window.sessionStorage.length - 1; index >= 0; index -= 1) {
        const key = window.sessionStorage.key(index);
        if (key?.startsWith("pss-api:")) window.sessionStorage.removeItem(key);
      }
    } catch { /* session storage may be unavailable */ }
  }
};

const initializeDataSync = () => {
  if (dataSyncInitialized || typeof window === "undefined") return;
  dataSyncInitialized = true;
  if (typeof BroadcastChannel !== "undefined") {
    dataSyncChannel = new BroadcastChannel("pss-data-sync");
    dataSyncChannel.addEventListener("message", (event) => {
      if (event.data?.type !== "invalidate") return;
      clearReadCaches();
      window.dispatchEvent(new CustomEvent(DATA_SYNC_EVENT));
    });
  }
  window.addEventListener("storage", (event) => {
    if (event.key !== DATA_SYNC_STORAGE_KEY || !event.newValue) return;
    clearReadCaches();
    window.dispatchEvent(new CustomEvent(DATA_SYNC_EVENT));
  });
};

const broadcastDataInvalidation = () => {
  if (typeof window === "undefined") return;
  initializeDataSync();
  clearReadCaches();
  window.dispatchEvent(new CustomEvent(DATA_SYNC_EVENT));
  dataSyncChannel?.postMessage({ type: "invalidate", at: Date.now() });
  try { window.localStorage.setItem(DATA_SYNC_STORAGE_KEY, String(Date.now())); } catch { /* storage may be unavailable */ }
};

export function subscribePssDataSync(listener: () => void) {
  if (typeof window === "undefined") return () => undefined;
  initializeDataSync();
  window.addEventListener(DATA_SYNC_EVENT, listener);
  return () => window.removeEventListener(DATA_SYNC_EVENT, listener);
}

export function clearPssReadCaches() {
  activeActor = null;
  actorGeneration++;
  sessionInFlight = null;
  clearReadCaches();
}

if (typeof window !== "undefined") initializeDataSync();

const expireAuthSession = () => {
  if (authExpiryInFlight) return authExpiryInFlight;
  authExpiryInFlight = (async () => {
    clearReadCaches();
    try { await createClient().auth.signOut({ scope: "local" }); } catch { /* the local session may already be invalid */ }
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("pss-auth-expired"));
  })().finally(() => { authExpiryInFlight = null; });
  return authExpiryInFlight;
};
let sessionInFlight: ReturnType<ReturnType<typeof createClient>["auth"]["getSession"]> | null = null;
const currentSession = () => {
  if (!sessionInFlight) {
    const pending = createClient().auth.getSession();
    sessionInFlight = pending;
    void pending.finally(() => { if (sessionInFlight === pending) sessionInFlight = null; }).catch(() => undefined);
  }
  return sessionInFlight;
};
// Restrict completed response caching to read-only lightweight reference
// data. Volatile business records and provider artifact URLs must be fresh;
// duplicate concurrent requests are still coalesced for all ordinary reads.
const isCacheableRead = (path: string) => [
  "/v1/provider-capabilities", "/v1/provider-account-policies",
  "/v1/client-courier-capabilities",
].includes(path);
function observeActor(userId: string | null) {
  if (activeActor === userId) return;
  activeActor = userId;
  ++actorGeneration;
  clearReadCaches();
}

export class PssApiError extends Error {
  readonly status: number;
  readonly payload: unknown;
  readonly category: PssErrorCategory;
  readonly providerCode?: string;
  readonly requestId?: string;
  readonly retryable: boolean;

  constructor(message: string, status: number, payload: unknown) {
    super(message);
    this.name = "PssApiError";
    this.status = status;
    this.payload = payload;
    const details = getPssErrorDetails(this);
    this.category = details.category;
    this.providerCode = details.providerCode;
    this.requestId = details.requestId;
    this.retryable = details.retryable;
  }
}

export type PssErrorCategory = "auth" | "permission" | "provider" | "configuration" | "network" | "server" | "request";
const PssErrorCategoryValues: PssErrorCategory[] = ["auth", "permission", "provider", "configuration", "network", "server", "request"];

export type PssErrorDetails = {
  category: PssErrorCategory;
  message: string;
  technicalMessage: string;
  providerCode?: string;
  requestId?: string;
  retryable: boolean;
  staleData: boolean;
};

const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" ? value as Record<string, unknown> : {};

/** Convert API failures into a stable, user-safe state without losing diagnostic metadata. */
export function getPssErrorDetails(error: unknown, fallback = "The request could not be completed."): PssErrorDetails {
  const source = error instanceof PssApiError ? { ...record(error.payload), status: error.status } : record(error);
  const nestedError = record(source.error);
  const technicalMessage = typeof nestedError.technical_message === "string" ? nestedError.technical_message : typeof (error as Error | undefined)?.message === "string" ? (error as Error).message : fallback;
  const contractCategory = nestedError.category;
  const status = typeof (error as PssApiError | undefined)?.status === "number" ? (error as PssApiError).status : Number(source.status ?? nestedError.status ?? 0);
  const providerCode = [nestedError.provider_code, nestedError.code, source.provider_code, source.providerCode].find((value) => typeof value === "string") as string | undefined;
  const requestId = [source.request_id, source.requestId, nestedError.request_id, nestedError.requestId].find((value) => typeof value === "string") as string | undefined;
  const normalized = technicalMessage.toLowerCase();
  const category: PssErrorCategory = PssErrorCategoryValues.includes(String(contractCategory) as PssErrorCategory) ? contractCategory as PssErrorCategory : status === 401 || normalized.includes("session has expired") ? "auth" : status === 403 ? "permission" : normalized.includes("not configured") || normalized.includes("configuration") ? "configuration" : providerCode || normalized.includes("provider") || normalized.includes("delhivery") ? "provider" : status >= 500 ? "server" : status === 0 ? "network" : "request";
  const userMessage = typeof nestedError.user_safe_message === "string" ? nestedError.user_safe_message : category === "auth" ? "Your session has expired. Please sign in again." : category === "permission" ? "You do not have permission to complete this operation." : category === "configuration" ? "This service is not available yet." : category === "provider" ? "The courier provider could not complete this operation." : category === "network" || category === "server" ? "We could not load the latest data. Please try again." : technicalMessage === "The PSS API request failed." ? fallback : technicalMessage;
  return { category, message: userMessage, technicalMessage, providerCode, requestId, retryable: typeof nestedError.retryable === "boolean" ? nestedError.retryable : category === "network" || category === "server" || category === "provider" || status === 408 || status === 409 || status === 429, staleData: typeof nestedError.stale_data === "boolean" ? nestedError.stale_data : false };
}

/** Optional per-workspace actor pin; never forwarded as a request field. */
export async function pssApi<T>(path: string, { expectedUserId, ...init }: RequestInit & { expectedUserId?: string } = {}): Promise<T> {
  initializeDataSync();
  const { data: { session } } = await currentSession();
  if (!session?.access_token) { observeActor(null); await expireAuthSession(); throw new Error("Your session has expired. Please sign in again."); }
  observeActor(session.user.id);
  init.signal?.throwIfAborted();
  if (expectedUserId && session.user.id !== expectedUserId) throw new Error("Your account changed. Reopen this workspace before continuing.");
  const baseUrl = process.env.NEXT_PUBLIC_PSS_API_URL;
  if (!baseUrl) throw new Error("PSS API is not configured.");
  const mutating = ["POST", "PUT", "PATCH", "DELETE"].includes((init.method ?? "GET").toUpperCase());
  const providerRefresh = !mutating && path.includes("refresh_provider=1");
  const bypassCache = !mutating && (init.cache === "no-store" || Boolean(init.signal));
  const sharedRead = !mutating && !providerRefresh && !bypassCache;
  const cacheKey = `${session.user.id}:${path}`;
  if (sharedRead) {
    if (isCacheableRead(path)) {
      const cached = getCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) return cached.value as T;
      if (cached) evictCache(cacheKey);
    }
    const pending = getInFlight.get(cacheKey);
    if (pending) return pending as Promise<T>;
  }
  const requestGeneration = readCacheGeneration;
  const requestActorGeneration = actorGeneration;
  const actorChanged = (id: string | undefined) => id !== session.user.id || actorGeneration !== requestActorGeneration;
  const request = (async () => {
  const controller = new AbortController();
  const callerAbort = () => controller.abort(init.signal?.reason);
  if (init.signal?.aborted) callerAbort();
  else init.signal?.addEventListener("abort", callerAbort, { once: true });
  const labelArtifactRequest = !mutating && /^\/v1\/shipments\/[^/]+\/(?:label|sticker)(?:\?|$)/.test(path);
  const timeout = globalThis.setTimeout(() => controller.abort(), labelArtifactRequest ? LABEL_TIMEOUT_MS : mutating ? MUTATION_TIMEOUT_MS : READ_TIMEOUT_MS);
  try {
    const endpoint = `${baseUrl.replace(/\/$/, "")}${path}`;
    const idempotencyKey = mutating ? (new Headers(init.headers).get("Idempotency-Key") ?? crypto.randomUUID()) : undefined;
    const requestHeaders = (accessToken: string) => {
      // RequestInit accepts plain objects, tuples, and Headers instances.
      // Preserve ordinary caller metadata, but never let it replace auth or
      // change the idempotency key between an initial attempt and a retry.
      const headers = new Headers(init.headers);
      headers.set("Authorization", `Bearer ${accessToken}`);
      if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
      if (idempotencyKey) headers.set("Idempotency-Key", idempotencyKey);
      return headers;
    };
    let response = await fetch(endpoint, { ...init, cache: "no-store", signal: controller.signal, headers: requestHeaders(session.access_token) });
    // A token can expire between getSession() and the route request. Refresh
    // once and retry the same request before surfacing an auth failure. This
    // is safe for mutations because the idempotency key is stable for the
    // retry, and it prevents a normal session refresh from looking like logout.
    if (response.status === 401) {
      const latest = await createClient().auth.getSession();
      if (actorChanged(latest.data.session?.user.id)) throw new Error("Your account changed. Reopen this workspace before continuing.");
      init.signal?.throwIfAborted();
      const refreshed = await createClient().auth.refreshSession();
      const refreshedToken = refreshed.data.session?.access_token;
      if (refreshedToken && actorChanged(refreshed.data.session?.user.id)) throw new Error("Your account changed. Reopen this workspace before continuing.");
      if (refreshedToken) response = await fetch(endpoint, { ...init, cache: "no-store", signal: controller.signal, headers: requestHeaders(refreshedToken) });
      else {
        const afterRefresh = await createClient().auth.getSession();
        if ((afterRefresh.data.session && actorChanged(afterRefresh.data.session.user.id)) || actorGeneration !== requestActorGeneration) throw new Error("Your account changed. Reopen this workspace before continuing.");
        await expireAuthSession(); throw new PssApiError("Your session has expired. Please sign in again.", 401, { error: { category: "auth", user_safe_message: "Your session has expired. Please sign in again." } });
      }
    }
    const payload = await response.json().catch((error) => {
      if (controller.signal.aborted) throw error;
      return null;
    }) as T & { ok?: boolean; error?: { message?: string; user_safe_message?: string } } | null;
    const current = await createClient().auth.getSession();
    if (actorChanged(current.data.session?.user.id)) throw new Error("Your account changed. Reopen this workspace before continuing.");
    init.signal?.throwIfAborted();
    if (response.status === 401) { await expireAuthSession(); throw new PssApiError("Your session has expired. Please sign in again.", 401, payload); }
    if (!response.ok) throw new PssApiError(payload?.error?.user_safe_message || payload?.error?.message || "The PSS API request failed.", response.status, payload);
    // Every authenticated Worker JSON success, including pending/202, has
    // ok:true. A proxy/login page or malformed 2xx body is not confirmation.
    // Do not cache it or let mutation consumers report a false success.
    if (!payload || typeof payload !== "object" || Array.isArray(payload) || payload.ok !== true) {
      if (mutating || providerRefresh) broadcastDataInvalidation();
      const message = mutating ? "The server response did not confirm this operation. Refresh and check the existing record before retrying." : "The server did not return a valid response. Please refresh and try again.";
      throw new PssApiError(message, 502, { error: { category: "server", user_safe_message: message, retryable: !mutating } });
    }
    if (sharedRead && isCacheableRead(path) && requestGeneration === readCacheGeneration) {
      cacheRead(cacheKey, payload);
    } else if (mutating || providerRefresh) {
      // A fresh ordinary GET is read-only. Broadcasting on cache bypass caused
      // data-sync subscribers to reload each other indefinitely.
      broadcastDataInvalidation();
    }
    return payload;
  } catch (caught) {
    if (init.signal?.aborted) init.signal.throwIfAborted();
    if (caught instanceof DOMException && caught.name === "AbortError") throw new Error("The request took too long. Please try again.");
    throw caught;
  } finally {
    globalThis.clearTimeout(timeout);
    init.signal?.removeEventListener("abort", callerAbort);
  }
  })();
  if (sharedRead) {
    getInFlight.set(cacheKey, request);
    void request.finally(() => {
      // An invalidation may have started a new request for the same key while
      // this older request was still running. Never remove its replacement.
      if (getInFlight.get(cacheKey) === request) getInFlight.delete(cacheKey);
    }).catch(() => undefined);
  }
  return request;
}

export async function pssApiFile(path: string): Promise<{ blob: Blob; contentType: string }> {
  const { data: { session } } = await currentSession();
  if (!session?.access_token) { observeActor(null); await expireAuthSession(); throw new Error("Your session has expired. Please sign in again."); }
  observeActor(session.user.id);
  const requestActorGeneration = actorGeneration;
  const actorChanged = (id: string | undefined) => id !== session.user.id || actorGeneration !== requestActorGeneration;
  const baseUrl = process.env.NEXT_PUBLIC_PSS_API_URL;
  if (!baseUrl) throw new Error("PSS API is not configured.");
  const endpoint = `${baseUrl.replace(/\/$/, "")}${path}`;
  const controller = new AbortController();
  const timeout = globalThis.setTimeout(() => controller.abort(), FILE_TIMEOUT_MS);
  try {
    const download = (accessToken: string) => fetch(endpoint, { cache: "no-store", signal: controller.signal, headers: { Authorization: `Bearer ${accessToken}` } });
    let response = await download(session.access_token);
    if (response.status === 401) {
      const latest = await createClient().auth.getSession();
      if (actorChanged(latest.data.session?.user.id)) throw new Error("Your account changed. Reopen this workspace before continuing.");
      const refreshed = await createClient().auth.refreshSession();
      const refreshedSession = refreshed.data.session;
      if (refreshedSession?.access_token && actorChanged(refreshedSession.user.id)) throw new Error("Your account changed. Reopen this workspace before continuing.");
      if (refreshedSession?.access_token) response = await download(refreshedSession.access_token);
    }
    if (response.status === 401) {
      const latest = await createClient().auth.getSession();
      if ((latest.data.session && actorChanged(latest.data.session.user.id)) || actorGeneration !== requestActorGeneration) throw new Error("Your account changed. Reopen this workspace before continuing.");
      await expireAuthSession();
      throw new PssApiError("Your session has expired. Please sign in again.", 401, { error: { category: "auth", user_safe_message: "Your session has expired. Please sign in again." } });
    }
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      const errorRecord = record(record(payload).error);
      throw new PssApiError(typeof errorRecord.user_safe_message === "string" ? errorRecord.user_safe_message : typeof errorRecord.message === "string" ? errorRecord.message : "The document download failed.", response.status, payload);
    }
    const contentType = response.headers.get("content-type") || "application/octet-stream";
    const mediaType = contentType.split(";", 1)[0].trim().toLowerCase();
    if (mediaType === "text/html" || mediaType === "application/xhtml+xml" || mediaType === "application/json" || mediaType.endsWith("+json")) {
      throw new Error("The server returned a response instead of the requested document. Please try again.");
    }
    const blob = await response.blob();
    if (!blob.size) throw new Error("The downloaded document is empty. Please try again.");
    const current = await createClient().auth.getSession();
    if (actorChanged(current.data.session?.user.id)) throw new Error("Your account changed. Reopen this workspace before continuing.");
    return { blob, contentType };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw new Error("The document download timed out. Check the provider response and try again.");
    throw error;
  } finally {
    // Keep the timeout active through body consumption, not just headers.
    globalThis.clearTimeout(timeout);
  }
}
