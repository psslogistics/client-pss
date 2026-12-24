import { NextResponse } from 'next/server';
import { recoveryCookieName, recoveryCookieOptions } from '@/lib/password-recovery';

export async function POST() {
  const response = NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  response.cookies.set(recoveryCookieName, '', recoveryCookieOptions(process.env.NODE_ENV === 'production', 0));
  return response;
}
