// path: app/api/leads/[id]/booking-notify/status/route.ts
// Local Octo only — GET ?eventId= : what each booking message (on booking,
// 1h before, 10m before) did on WhatsApp, SMS and email, for the Bookings tab.
import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/lib/auth'
import { assertLeadAccess } from '@/lib/leadAccess'
import { isLocalOcto } from '@/lib/localOcto'
import { bookingMessageStatus, loadBooking } from '@/lib/bookingNotify'

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const access = await assertLeadAccess(getSession(req), params.id)
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })
  const clientId = access.lead.client_id
  const eventId = req.nextUrl.searchParams.get('eventId') || ''
  if (!isLocalOcto(clientId) || !eventId) return NextResponse.json({ messages: [] })
  const booking = await loadBooking(clientId, eventId)
  if (!booking || booking.lead.id !== params.id) return NextResponse.json({ messages: [] })
  return NextResponse.json({ messages: await bookingMessageStatus(clientId, eventId) })
}
