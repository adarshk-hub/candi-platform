// path: app/api/clients/[id]/google-calendar/route.ts
// Local Octo only — Settings > Google Calendar.
//   GET    — { available, configured, connected, email, connectedAt }
//   POST   — sync all upcoming bookings to Google now
//   DELETE — disconnect
import { NextRequest, NextResponse } from 'next/server'
import { query } from '@/lib/db'
import { getSession } from '@/lib/auth'
import { canEditSection } from '@/lib/settingsSections'
import { isLocalOcto } from '@/lib/localOcto'
import { logSettingsActivity } from '@/lib/settingsActivityLog'
import {
  clearGoogleCalendarConfig,
  getGoogleCalendarConfig,
  googleConfigured,
  syncBookingToGoogle,
} from '@/lib/googleCalendar'

export const maxDuration = 60

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const session = getSession(req)
  if (!canEditSection(session, params.id, 'google_calendar')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (!isLocalOcto(params.id)) return NextResponse.json({ available: false })
  const cfg = await getGoogleCalendarConfig(params.id)
  return NextResponse.json({
    available: true,
    configured: googleConfigured(),
    connected: !!cfg,
    email: cfg?.email || null,
    connectedAt: cfg?.connectedAt || null,
  })
}

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const session = getSession(req)
  if (!canEditSection(session, params.id, 'google_calendar')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (!isLocalOcto(params.id) || !(await getGoogleCalendarConfig(params.id))) {
    return NextResponse.json({ error: 'Google Calendar is not connected.' }, { status: 400 })
  }
  const rows = await query<{ id: string }>(
    `SELECT e.id FROM events e JOIN leads l ON l.id = e.lead_id
     WHERE l.client_id = $1 AND e.event_type IN ('call_booked', 'session_booked')
       AND e.status IN ('scheduled', 'confirmed') AND e.event_date >= CURRENT_DATE
     ORDER BY e.event_date LIMIT 100`,
    [params.id]
  )
  for (const r of rows) await syncBookingToGoogle(params.id, r.id)
  return NextResponse.json({ ok: true, synced: rows.length })
}

export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  const session = getSession(req)
  if (!canEditSection(session, params.id, 'google_calendar')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (!isLocalOcto(params.id)) return NextResponse.json({ error: 'Not available.' }, { status: 400 })
  await clearGoogleCalendarConfig(params.id)
  await logSettingsActivity(params.id, session, 'Google Calendar', 'Google Calendar disconnected')
  return NextResponse.json({ ok: true })
}
