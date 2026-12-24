import type { SupabaseClient } from "@supabase/supabase-js";

export type VerifiedPasswordSession = { userId: string; sessionId: string; accessToken: string };

export async function verifiedPasswordSession(supabase: SupabaseClient): Promise<VerifiedPasswordSession | null> {
  const current = await supabase.auth.getSession();
  const session = current.data.session;
  if (current.error || !session?.access_token) return null;
  // Never rely on getSession() user metadata alone; both checks must
  // authenticate exactly the bearer that will be used for the change.
  const [user, verified] = await Promise.all([
    supabase.auth.getUser(session.access_token),
    supabase.auth.getClaims(session.access_token),
  ]);
  const userId = user.data.user?.id;
  const claims = verified.data?.claims;
  if (user.error || verified.error || !userId || userId !== session.user.id || claims?.sub !== userId || typeof claims.session_id !== "string" || !claims.session_id.trim()) return null;
  return { userId, sessionId: claims.session_id, accessToken: session.access_token };
}

type PasswordWorkerResult = {
  status: number;
  body: { ok: boolean; password_changed: boolean | null; setup_complete: boolean; user_id?: string; error?: string };
};

const failure = (status: number, error: string, passwordChanged: boolean | null = false): PasswordWorkerResult => ({ status, body: { ok: false, password_changed: passwordChanged, setup_complete: false, error } });

export async function changeVerifiedPassword(session: VerifiedPasswordSession, password: string): Promise<PasswordWorkerResult> {
  const base = process.env.NEXT_PUBLIC_PSS_API_URL;
  if (!base) return failure(503, "Password changes are temporarily unavailable. Contact PSS support.");
  let endpoint: URL;
  try {
    endpoint = new URL(base);
    if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) throw new Error("Invalid API base");
    endpoint.pathname = endpoint.pathname.replace(/\/$/, "") + "/v1/auth/password-change";
  } catch { return failure(503, "Password changes are temporarily unavailable. Contact PSS support."); }
  try {
    const response = await fetch(endpoint, {
      method: "POST", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(35000),
      headers: { Authorization: `Bearer ${session.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ password, expected_user_id: session.userId, expected_session_id: session.sessionId, required: false }),
    });
    const payload = await response.json().catch(() => null) as { ok?: boolean; password_changed?: boolean | null; setup_complete?: boolean; user_id?: string; error?: { code?: string; message?: string } } | null;
    if (response.ok && payload?.ok === true && payload.password_changed === true && payload.setup_complete === true && payload.user_id === session.userId) {
      return { status: 200, body: { ok: true, password_changed: true, setup_complete: true, user_id: session.userId } };
    }
    if (response.status === 409 && payload?.ok === false && payload.password_changed === true && payload.setup_complete === false && (payload.user_id === undefined || payload.user_id === session.userId)) return failure(409, "Your password was updated, but the workspace confirmation could not complete. Contact PSS support before another change.", true);
    // After an unsuccessful or malformed upstream response, never assume a
    // password update did not occur. The request is deliberately not retried.
    if (response.ok || !payload || payload.ok !== false || payload.password_changed === null || response.status >= 500) {
      return failure(503, "The password update could not be confirmed. Try signing in with your new password before requesting another reset link.", null);
    }
    if (response.status === 401) return failure(401, "Your session has expired. Please sign in again.");
    if (response.status === 403) return failure(403, "Your account is not eligible for this password change. Contact PSS support.");
    // Do not echo upstream details (which may include sensitive auth errors).
    return failure(response.status >= 400 && response.status < 500 ? response.status : 400, "The password was not changed. Choose a valid new password or contact PSS support.");
  } catch {
    return failure(503, "The password update could not be confirmed. Try signing in with your new password before requesting another reset link.", null);
  }
}
