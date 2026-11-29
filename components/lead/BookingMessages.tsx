// path: components/lead/BookingMessages.tsx
'use client'

import { useEffect, useState } from 'react'
import { Check, Clock, Loader2, MessageCircle, MessageSquare, Mail, Minus, X } from 'lucide-react'

interface Msg {
  kind: 'on_booking' | 'before_1h' | 'before_10m'
  channel: 'whatsapp' | 'sms' | 'email'
  state: 'sent' | 'failed' | 'sending' | 'scheduled' | 'skipped' | 'not_sent'
  at: string | null
  error?: string | null
}

const KIND_LABEL: Record<string, string> = {
  on_booking: 'On booking',
  before_1h: '1 hour before',
  before_10m: '10 min before',
}
const CHANNEL: Record<string, { label: string; icon: any }> = {
  whatsapp: { label: 'WhatsApp', icon: MessageCircle },
  sms: { label: 'SMS', icon: MessageSquare },
  email: { label: 'Email', icon: Mail },
}
const STATE: Record<string, { label: string; icon: any; cls: string }> = {
  sent: { label: 'Sent', icon: Check, cls: 'text-green-500' },
  failed: { label: 'Failed', icon: X, cls: 'text-red-400' },
  sending: { label: 'Sending…', icon: Loader2, cls: 'text-blue-400' },
  scheduled: { label: 'Scheduled', icon: Clock, cls: 'text-blue-400' },
  skipped: { label: "Won't send", icon: Minus, cls: 'text-muted' },
  not_sent: { label: 'Not sent', icon: Minus, cls: 'text-muted' },
}

// Local Octo only: under each booked call, the WhatsApp / SMS / email sent on
// booking and the 1h / 10m reminders still to come. Renders nothing for
// other schools (the API returns an empty list).
export default function BookingMessages({ leadId, eventId, version }: { leadId: string; eventId: string; version: number }) {
  const [msgs, setMsgs] = useState<Msg[]>([])

  useEffect(() => {
    let cancelled = false
    let timer: any
    const load = (again: number) =>
      fetch(`/api/leads/${leadId}/booking-notify/status?eventId=${encodeURIComponent(eventId)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (cancelled) return
          const list: Msg[] = d?.messages || []
          setMsgs(list)
          // Booking messages go out in the background — look again shortly.
          if (again > 0 && list.some((m) => m.state === 'sending')) timer = setTimeout(() => load(again - 1), 4000)
        })
        .catch(() => {})
    load(5)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [leadId, eventId, version])

  if (msgs.length === 0) return null

  return (
    <div className="mt-3 space-y-2 border-t border-border pt-3">
      {(['on_booking', 'before_1h', 'before_10m'] as const).map((kind) => {
        const rows = msgs.filter((m) => m.kind === kind)
        if (rows.length === 0) return null
        return (
          <div key={kind} className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            <span className="w-24 shrink-0 text-muted">{KIND_LABEL[kind]}</span>
            {rows.map((m) => {
              const ch = CHANNEL[m.channel]
              const st = STATE[m.state]
              const tip = [st.label, m.at, m.error].filter(Boolean).join(' · ')
              return (
                <span key={m.channel} title={tip} className="flex items-center gap-1 text-fg">
                  <ch.icon size={12} className="text-muted2" />
                  {ch.label}
                  <st.icon size={12} className={`${st.cls} ${m.state === 'sending' ? 'animate-spin' : ''}`} />
                  <span className={st.cls}>
                    {st.label}
                    {m.at && (m.state === 'scheduled' || m.state === 'sent') ? ` ${m.at}` : ''}
                  </span>
                </span>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}
