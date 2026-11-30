// path: components/settings/panels/GoogleCalendarPanel.tsx
'use client'

import { useEffect, useState } from 'react'
import { CalendarDays, Check } from 'lucide-react'

interface Status {
  available: boolean
  configured: boolean
  connected: boolean
  email: string | null
  connectedAt: string | null
}

// Local Octo only: connect Adarsh's Google Calendar. Booked calls go there
// automatically; the calendar's other events show on the Bookings calendar.
export default function GoogleCalendarPanel({ clientId }: { clientId: string }) {
  const [status, setStatus] = useState<Status | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  function load() {
    fetch(`/api/clients/${clientId}/google-calendar`)
      .then((r) => (r.ok ? r.json() : null))
      .then(setStatus)
  }
  useEffect(() => {
    load()
    // Result of the Google sign-in, passed back in the URL.
    const gc = new URLSearchParams(window.location.search).get('gc')
    if (gc === 'connected') setMessage('Google Calendar connected.')
    else if (gc) setError(gc)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId])

  async function syncNow() {
    setBusy(true)
    setMessage('')
    setError('')
    try {
      const res = await fetch(`/api/clients/${clientId}/google-calendar`, { method: 'POST' })
      const b = await res.json().catch(() => ({}))
      if (!res.ok) return setError(b.error || 'Could not sync.')
      setMessage(`${b.synced} upcoming booking${b.synced === 1 ? '' : 's'} sent to Google Calendar.`)
    } finally {
      setBusy(false)
    }
  }

  async function disconnect() {
    setBusy(true)
    setMessage('')
    setError('')
    try {
      await fetch(`/api/clients/${clientId}/google-calendar`, { method: 'DELETE' })
      load()
    } finally {
      setBusy(false)
    }
  }

  if (!status) return <p className="text-muted">Loading…</p>
  if (!status.available) return <p className="text-muted">Google Calendar is not available for this institute.</p>

  return (
    <div className="space-y-5">
      <div className="rounded-card border border-border bg-card p-5">
        <div className="mb-1 flex items-center gap-2">
          <CalendarDays size={18} className="text-blue-500" />
          <h2 className="text-lg font-bold text-fg">Google Calendar</h2>
        </div>
        <p className="text-sm text-muted2">
          Every call booked in the CRM is added to this Google Calendar with the Meet link — moved when rescheduled,
          greyed when done, removed when cancelled. The calendar&apos;s other events show on the Bookings calendar here (in
          grey) so you can see busy times. Leads don&apos;t get a Google invite.
        </p>
      </div>

      <div className="rounded-card border border-border bg-card p-5">
        {!status.configured ? (
          <p className="text-sm text-red-400">
            GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not set in Vercel yet.
          </p>
        ) : status.connected ? (
          <div className="flex flex-wrap items-center gap-3">
            <span className="flex items-center gap-2 text-sm text-fg">
              <Check size={16} className="text-green-500" />
              Connected to <b>{status.email || 'Google'}</b>
            </span>
            <button
              onClick={syncNow}
              disabled={busy}
              className="ml-auto rounded-md border border-border px-3 py-1.5 text-sm text-fg hover:bg-card2 disabled:opacity-50"
            >
              Send upcoming bookings now
            </button>
            <button
              onClick={disconnect}
              disabled={busy}
              className="rounded-md border border-border px-3 py-1.5 text-sm text-muted2 hover:text-fg disabled:opacity-50"
            >
              Disconnect
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-muted2">Sign in with adarsh.k@localocto.com and allow calendar access.</p>
            <a
              href={`/api/google-calendar/connect?clientId=${encodeURIComponent(clientId)}`}
              className="ml-auto rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500"
            >
              Connect Google Calendar
            </a>
          </div>
        )}
        {message && <p className="mt-3 text-sm text-green-500">{message}</p>}
        {error && <p className="mt-3 text-sm text-red-400">{error}</p>}
      </div>
    </div>
  )
}
