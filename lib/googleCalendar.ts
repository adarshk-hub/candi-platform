// path: lib/googleCalendar.ts
// Google Calendar — Local Octo only.
//
// Connected once in Settings > Google Calendar (OAuth, the account picks
// itself — adarsh.k@localocto.com). The refresh token is stored encrypted in
// clients.google_calendar = { email, refreshToken, calendarId, connectedAt }.
//
//   CRM -> Google: every booked call / visit is created in that calendar,
//     moved when rescheduled, greyed when done / no-show, and removed when
//     cancelled. The Google event id is kept in events.google_event_id.
//   Google -> CRM: the calendar's other events are listed on the CRM
//     Bookings calendar (read only), so busy times are visible.
//
// Env (Vercel): GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET. ENCRYPTION_KEY is
// reused for the token.
import { queryAsClient } from './db'
import { isLocalOcto } from './localOcto'
import { encrypt, decrypt } from './waEncryption'

export const GOOGLE_SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/calendar.events']
export const MEET_LINK = 'https://meet.google.com/iqw-idbd-sjt'
const DURATION_MIN = 30
const API = 'https://www.googleapis.com/calendar/v3'

export interface GoogleCalendarConfig {
  email: string
  refreshToken: string // encrypted
  calendarId: string
  connectedAt: string
}

export function googleConfigured(): boolean {
  return !!process.env.GOOGLE_CLIENT_ID && !!process.env.GOOGLE_CLIENT_SECRET
}

export async function getGoogleCalendarConfig(clientId: string): Promise<GoogleCalendarConfig | null> {
  if (!isLocalOcto(clientId)) return null
  try {
    const [row] = await queryAsClient<{ google_calendar: GoogleCalendarConfig | null }>(
      clientId,
      'SELECT google_calendar FROM clients WHERE id = $1',
      [clientId]
    )
    const c = row?.google_calendar
    return c?.refreshToken ? c : null
  } catch {
    return null // column not added yet
  }
}

export async function saveGoogleCalendarConfig(clientId: string, email: string, refreshToken: string) {
  const cfg: GoogleCalendarConfig = {
    email,
    refreshToken: encrypt(refreshToken),
    calendarId: 'primary',
    connectedAt: new Date().toISOString(),
  }
  await queryAsClient(clientId, 'UPDATE clients SET google_calendar = $1 WHERE id = $2', [JSON.stringify(cfg), clientId])
}

export async function clearGoogleCalendarConfig(clientId: string) {
  await queryAsClient(clientId, 'UPDATE clients SET google_calendar = NULL WHERE id = $1', [clientId])
}

// Exchanges the OAuth code from the callback for tokens.
export async function exchangeGoogleCode(code: string, redirectUri: string) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID || '',
      client_secret: process.env.GOOGLE_CLIENT_SECRET || '',
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  })
  const b = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(b.error_description || b.error || `Google token error ${res.status}`)
  let email = ''
  try {
    email = JSON.parse(Buffer.from(String(b.id_token).split('.')[1], 'base64url').toString()).email || ''
  } catch {}
  return { refreshToken: b.refresh_token as string | undefined, email }
}

// Short-lived access token, cached per warm function.
const tokenCache = new Map<string, { token: string; exp: number }>()
async function accessToken(clientId: string, cfg: GoogleCalendarConfig): Promise<string> {
  const cached = tokenCache.get(clientId)
  if (cached && cached.exp > Date.now() + 60_000) return cached.token
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID || '',
      client_secret: process.env.GOOGLE_CLIENT_SECRET || '',
      refresh_token: decrypt(cfg.refreshToken),
      grant_type: 'refresh_token',
    }),
  })
  const b = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(b.error_description || b.error || `Google token refresh failed (${res.status})`)
  tokenCache.set(clientId, { token: b.access_token, exp: Date.now() + (b.expires_in || 3600) * 1000 })
  return b.access_token
}

async function gcal(clientId: string, cfg: GoogleCalendarConfig, method: string, path: string, body?: any) {
  const token = await accessToken(clientId, cfg)
  const res = await fetch(`${API}/calendars/${encodeURIComponent(cfg.calendarId)}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = res.status === 204 ? null : await res.json().catch(() => null)
  return { ok: res.ok, status: res.status, data }
}

function addMinutes(date: string, time: string, mins: number): string {
  // Plain wall-clock arithmetic in IST — no Date timezone conversion.
  const [h, m] = time.split(':').map(Number)
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCMinutes(h * 60 + m + mins)
  return d.toISOString().slice(0, 19)
}

async function logActivity(clientId: string, leadId: string, title: string, description: string) {
  await queryAsClient(
    clientId,
    `INSERT INTO activity_log (lead_id, activity_type, title, description) VALUES ($1, 'system', $2, $3)`,
    [leadId, title, description]
  ).catch(() => {})
}

// Creates / updates / removes the Google event for one CRM booking, matching
// its current state. Never throws; failures go to the lead's Remarks.
export async function syncBookingToGoogle(clientId: string, eventId: string): Promise<void> {
  try {
    const cfg = await getGoogleCalendarConfig(clientId)
    if (!cfg || !googleConfigured()) return
    const [e] = await queryAsClient<any>(
      clientId,
      `SELECT e.id, e.event_type, e.status, e.google_event_id,
              to_char(e.event_date, 'YYYY-MM-DD') AS d, to_char(e.event_time, 'HH24:MI') AS t,
              l.id AS lead_id, l.full_name, l.child_name, l.whatsapp_number, l.email, l.lead_number
       FROM events e JOIN leads l ON l.id = e.lead_id WHERE e.id = $1`,
      [eventId]
    )
    if (!e || !['call_booked', 'session_booked'].includes(e.event_type)) return

    if (e.status === 'cancelled') {
      if (e.google_event_id) {
        await gcal(clientId, cfg, 'DELETE', `/events/${encodeURIComponent(e.google_event_id)}`)
        await queryAsClient(clientId, 'UPDATE events SET google_event_id = NULL WHERE id = $1', [eventId]).catch(() => {})
      }
      return
    }
    if (!e.d || !e.t) return

    const kind = e.event_type === 'call_booked' ? 'Call' : 'Meet'
    const mark = e.status === 'completed' ? '✓ ' : e.status === 'no_show' ? '✕ ' : ''
    const body = {
      summary: `${mark}${kind}: ${e.full_name}${e.child_name ? ` (${e.child_name})` : ''}`,
      description: [
        `Lead #${e.lead_number} — ${e.full_name}`,
        e.child_name ? `Company: ${e.child_name}` : '',
        `Phone: ${e.whatsapp_number}`,
        e.email ? `Email: ${e.email}` : '',
        '',
        `Join: ${MEET_LINK}`,
        '',
        'Booked from Candi Connect CRM — change it there.',
      ]
        .filter((x, i, a) => x !== '' || a[i - 1] !== '')
        .join('\n'),
      location: MEET_LINK,
      start: { dateTime: `${e.d}T${e.t}:00`, timeZone: 'Asia/Kolkata' },
      end: { dateTime: addMinutes(e.d, e.t, DURATION_MIN), timeZone: 'Asia/Kolkata' },
      // Grey once done / no-show.
      colorId: mark ? '8' : undefined,
      extendedProperties: { private: { crm_event_id: e.id } },
      reminders: { useDefault: true },
    }

    let res = e.google_event_id
      ? await gcal(clientId, cfg, 'PUT', `/events/${encodeURIComponent(e.google_event_id)}`, body)
      : null
    // New booking, or the Google event was deleted by hand — create it.
    if (!res || res.status === 404 || res.status === 410) {
      res = await gcal(clientId, cfg, 'POST', '/events', body)
      if (res.ok && res.data?.id) {
        await queryAsClient(clientId, 'UPDATE events SET google_event_id = $1 WHERE id = $2', [res.data.id, eventId])
      }
    }
    if (!res.ok) {
      const msg = res.data?.error?.message || `HTTP ${res.status}`
      console.error('[google-calendar] sync failed', msg)
      await logActivity(clientId, e.lead_id, 'Google Calendar Failed', `Could not update Google Calendar: ${msg}`)
    }
  } catch (err: any) {
    console.error('[google-calendar] sync error', err)
  }
}

export interface GoogleEventRow {
  id: string
  summary: string
  date: string // YYYY-MM-DD (IST)
  time: string | null // HH:MM (IST), null for all-day
  link: string | null
}

// The calendar's own events for a month (YYYY-MM), leaving out the ones the
// CRM created — those are already on the CRM calendar as bookings.
export async function listGoogleEvents(clientId: string, month: string): Promise<GoogleEventRow[]> {
  const cfg = await getGoogleCalendarConfig(clientId)
  if (!cfg || !googleConfigured() || !/^\d{4}-\d{2}$/.test(month)) return []
  const [y, m] = month.split('-').map(Number)
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
  const qs = new URLSearchParams({
    timeMin: `${month}-01T00:00:00+05:30`,
    timeMax: `${next}-01T00:00:00+05:30`,
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: '250',
    timeZone: 'Asia/Kolkata',
  })
  const res = await gcal(clientId, cfg, 'GET', `/events?${qs.toString()}`)
  if (!res.ok) throw new Error(res.data?.error?.message || `Google Calendar error ${res.status}`)
  const out: GoogleEventRow[] = []
  for (const ev of res.data?.items || []) {
    if (ev.status === 'cancelled' || ev.extendedProperties?.private?.crm_event_id) continue
    if (ev.start?.date) {
      out.push({ id: ev.id, summary: ev.summary || '(busy)', date: ev.start.date, time: null, link: ev.htmlLink || null })
      continue
    }
    const dt: string = ev.start?.dateTime || ''
    if (!dt) continue
    // Shown in IST whatever zone the event was made in.
    const ist = new Date(new Date(dt).getTime() + 330 * 60_000).toISOString()
    out.push({ id: ev.id, summary: ev.summary || '(busy)', date: ist.slice(0, 10), time: ist.slice(11, 16), link: ev.htmlLink || null })
  }
  return out
}
