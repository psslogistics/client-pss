import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { createClient } from '@/lib/supabase/server';
import { recoveryCookieName, hasRecoveryIdentity } from '@/lib/password-recovery';
import { verifiedPasswordSession } from '@/lib/server-password-change';

export async function GET() {
  const recoveryCookie = (await cookies()).get(recoveryCookieName)?.value;
  const verified = recoveryCookie ? await verifiedPasswordSession(await createClient()) : null;
  const allowed = Boolean(verified && hasRecoveryIdentity(recoveryCookie, verified.userId, verified.sessionId));
  return NextResponse.json(allowed && verified ? { allowed: true, user_id: verified.userId, session_id: verified.sessionId } : { allowed: false }, { status: allowed ? 200 : 401, headers: { 'Cache-Control': 'no-store' } });
}
