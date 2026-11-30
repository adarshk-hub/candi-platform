// path: app/api/google-calendar/callback/route.ts
// Google sends the user back here after "Connect Google Calendar". Saves the
// refresh token (encrypted) and returns to Settings > Google Calendar.
import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/lib/auth'
import { canEditSection } from '@/lib/settingsSections'
import { isLocalOcto } from '@/lib/localOcto'
import { decrypt } from '@/lib/waEncryption'
import { exchangeGoogleCode, saveGoogleCalendarConfig } from '@/lib/googleCalendar'
import { runAsClient } from '@/lib/db'

export async function GET(req: NextRequest) {
  const back = (msg: string) =>
    NextResponse.redirect(`${req.nextUrl.origin}/settings/customize?panel=google_calendar&gc=${encodeURIComponent(msg)}`)
  const sp = req.nextUrl.searchParams
  if (sp.get('error')) return back(sp.get('error') === 'access_denied' ? 'Access was not allowed.' : String(sp.get('error')))

  let state: { clientId: string; userId: string; ts: number }
  try {
    state = JSON.parse(decrypt(sp.get('state') || ''))
  } catch {
    return back('Invalid link — try Connect again.')
  }
  const session = getSession(req)
  if (
    Date.now() - state.ts > 15 * 60_000 ||
    !session ||
    session.id !== state.userId ||
    !canEditSection(session, state.clientId, 'google_calendar') ||
    !isLocalOcto(state.clientId)
  ) {
    return back('Link expired — try Connect again.')
  }
  try {
    const { refreshToken, email } = await exchangeGoogleCode(
      sp.get('code') || '',
      `${req.nextUrl.origin}/api/google-calendar/callback`
    )
    if (!refreshToken) return back('Google did not return a token — try Connect again.')
    await runAsClient(state.clientId, () => saveGoogleCalendarConfig(state.clientId, email, refreshToken))
    return back('connected')
  } catch (err: any) {
    return back(err?.message || 'Could not connect.')
  }
}
