// path: app/api/google-calendar/events/route.ts
// GET ?month=YYYY-MM — the connected Google Calendar's own events (not the
// ones the CRM created), for the Bookings calendar. Local Octo only; empty
// for everyone else or when not connected.
import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/lib/auth'
import { isLocalOcto } from '@/lib/localOcto'
import { listGoogleEvents } from '@/lib/googleCalendar'

export async function GET(req: NextRequest) {
  const session = getSession(req)
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const clientId = session.clientId
  if (!clientId || !isLocalOcto(clientId)) return NextResponse.json([])
  try {
    return NextResponse.json(await listGoogleEvents(clientId, req.nextUrl.searchParams.get('month') || ''))
  } catch (err: any) {
    console.error('[google-calendar] list failed', err)
    return NextResponse.json([])
  }
}
