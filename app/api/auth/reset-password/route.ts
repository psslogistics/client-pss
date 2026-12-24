import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { createClient } from '@/lib/supabase/server';
import { recoveryCookieName, recoveryCookieOptions, hasRecoveryIdentity } from '@/lib/password-recovery';
import { changeVerifiedPassword, verifiedPasswordSession } from '@/lib/server-password-change';

export async function POST(request: Request) {
  if (request.headers.get('origin') !== new URL(request.url).origin || !request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) return NextResponse.json({ error: 'Invalid recovery request.' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
  const recoveryCookie = (await cookies()).get(recoveryCookieName)?.value;
  const verified = recoveryCookie ? await verifiedPasswordSession(await createClient()) : null;
  if (!verified || !hasRecoveryIdentity(recoveryCookie, verified.userId, verified.sessionId)) return NextResponse.json({ error: 'Use the secure password-reset link sent to your email.' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  const body: unknown = await request.json().catch(() => null);
  const { password, expected_user_id, expected_session_id } = body && typeof body === 'object' ? body as Record<string, unknown> : {};
  if (typeof password !== 'string' || password.length < 8) return NextResponse.json({ error: 'Password must be at least 8 characters.' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  if (verified.userId !== expected_user_id || verified.sessionId !== expected_session_id) return NextResponse.json({ error: 'Your recovery session changed. Open a new reset link before continuing.' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  const result = await changeVerifiedPassword(verified, password);
  const response = NextResponse.json(result.body, { status: result.status, headers: { 'Cache-Control': 'no-store' } });
  if (result.body.password_changed !== false) {
    // On confirmed or uncertain mutation consume the browser proof. Do not
    // replay a possibly completed password change from the recovery screen.
    response.cookies.set(recoveryCookieName, '', recoveryCookieOptions(new URL(request.url).protocol === 'https:' || process.env.NODE_ENV === 'production', 0));
  }
  return response;
}
