// path: app/api/google-calendar/connect/route.ts
// Local Octo only: starts "Connect Google Calendar" (Settings > Google
// Calendar). GET ?clientId= — redirects to Google's consent screen.
import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/lib/auth'
import { canEditSection } from '@/lib/settingsSections'
import { isLocalOcto } from '@/lib/localOcto'
import { encrypt } from '@/lib/waEncryption'
import { GOOGLE_SCOPES, googleConfigured } from '@/lib/googleCalendar'

export async function GET(req: NextRequest) {
  const session = getSession(req)
  const clientId = req.nextUrl.searchParams.get('clientId') || ''
  if (!canEditSection(session, clientId, 'google_calendar') || !isLocalOcto(clientId)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  if (!googleConfigured()) {
    return NextResponse.json({ error: 'GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET are not set in Vercel.' }, { status: 400 })
  }
  // State is encrypted so the callback can trust which client it is for.
  const state = encrypt(JSON.stringify({ clientId, userId: session!.id, ts: Date.now() }))
  const qs = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!,
    redirect_uri: `${req.nextUrl.origin}/api/google-calendar/callback`,
    response_type: 'code',
    scope: GOOGLE_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent', // always returns a refresh token
    include_granted_scopes: 'true',
    login_hint: 'adarsh.k@localocto.com',
    state,
  })
  return NextResponse.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${qs.toString()}`)
}
