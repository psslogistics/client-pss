import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { changeVerifiedPassword, verifiedPasswordSession } from '@/lib/server-password-change';

const respond = (error: string, status: number) => NextResponse.json({ ok: false, password_changed: false, setup_complete: false, error }, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(request: Request) {
  // Reject cross-site submissions; the signed-in browser posts JSON only to
  // its own origin. Never accept a service-role credential from the caller.
  if (request.headers.get('origin') !== new URL(request.url).origin || !request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) return respond('Invalid password-change request.', 403);
  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return respond('Use a valid password-change request.', 400);
  const { password, expected_user_id, expected_session_id } = body as Record<string, unknown>;
  if (typeof password !== 'string' || password.length < 8 || typeof expected_user_id !== 'string' || typeof expected_session_id !== 'string') return respond('Use at least 8 characters and a valid session.', 400);
  const verified = await verifiedPasswordSession(await createClient());
  if (!verified) return respond('Your session has expired. Please sign in again.', 401);
  if (verified.userId !== expected_user_id || verified.sessionId !== expected_session_id) return respond('Your account changed. Reopen settings before continuing.', 409);
  const result = await changeVerifiedPassword(verified, password);
  return NextResponse.json(result.body, { status: result.status, headers: { 'Cache-Control': 'no-store' } });
}
