// path: components/settings/panels/CounsellorAlertsPanel.tsx
'use client'

import { useEffect, useState } from 'react'
import { BellRing } from 'lucide-react'

type Kind = 'new_lead' | 'booking'
interface Config {
  numbers: string[]
  new_lead: { enabled: boolean; template: string }
  booking: { enabled: boolean; template: string }
}
interface WaTemplate {
  name: string
  body: string
  variables: number
}

const ALERTS: { key: Kind; label: string; hint: string; vars: string }[] = [
  {
    key: 'new_lead',
    label: 'New lead',
    hint: 'Sent the moment a lead comes in, from any source.',
    vars: '{{1}} name · {{2}} phone · {{3}} source',
  },
  {
    key: 'booking',
    label: 'Call booked',
    hint: 'Sent when a call is booked or rescheduled.',
    vars: '{{1}} "call" · {{2}} name · {{3}} date & time',
  },
]

const input =
  'w-full rounded-md border border-border bg-card2 px-3 py-2 text-sm text-fg outline-none focus:border-blue-500'

// Local Octo only: WhatsApp alerts to the team's two numbers.
export default function CounsellorAlertsPanel({ clientId }: { clientId: string }) {
  const [config, setConfig] = useState<Config | null>(null)
  const [templates, setTemplates] = useState<WaTemplate[]>([])
  const [available, setAvailable] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    fetch(`/api/clients/${clientId}/counsellor-alerts`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        setAvailable(!!d?.available)
        if (d?.config) setConfig({ ...d.config, numbers: [d.config.numbers?.[0] || '', d.config.numbers?.[1] || ''] })
        setTemplates(d?.waTemplates || [])
      })
  }, [clientId])

  function setAlert(kind: Kind, patch: Partial<Config['new_lead']>) {
    setConfig((c) => (c ? { ...c, [kind]: { ...c[kind], ...patch } } : c))
    setMessage('')
  }

  async function save() {
    if (!config) return
    setSaving(true)
    setError('')
    setMessage('')
    try {
      const res = await fetch(`/api/clients/${clientId}/counsellor-alerts`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config }),
      })
      const b = await res.json().catch(() => ({}))
      if (!res.ok) return setError(b.error || 'Could not save.')
      setConfig({ ...b.config, numbers: [b.config.numbers?.[0] || '', b.config.numbers?.[1] || ''] })
      setMessage('Saved.')
    } finally {
      setSaving(false)
    }
  }

  async function test(kind: Kind) {
    setError('')
    setMessage('')
    const res = await fetch(`/api/clients/${clientId}/counsellor-alerts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind }),
    })
    setMessage(res.ok ? 'Test alert sent to the saved numbers — check WhatsApp.' : 'Could not send the test.')
  }

  if (!available) return <p className="text-muted">Counsellor alerts are not available for this institute.</p>
  if (!config) return <p className="text-muted">Loading…</p>

  return (
    <div className="space-y-5">
      <div className="rounded-card border border-border bg-card p-5">
        <div className="mb-1 flex items-center gap-2">
          <BellRing size={18} className="text-blue-500" />
          <h2 className="text-lg font-bold text-fg">Counsellor Alerts</h2>
        </div>
        <p className="text-sm text-muted2">
          WhatsApp alerts to your team when a new lead comes in and when a call is booked, sent to the numbers below
          with your approved templates.
        </p>
      </div>

      <div className="rounded-card border border-border bg-card p-5">
        <h3 className="mb-3 font-semibold text-fg">Alert numbers</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          {[0, 1].map((i) => (
            <label key={i} className="text-xs text-muted">
              Number {i + 1}
              <input
                value={config.numbers[i] || ''}
                onChange={(e) => {
                  const numbers = [...config.numbers]
                  numbers[i] = e.target.value
                  setConfig({ ...config, numbers })
                  setMessage('')
                }}
                placeholder="9876543210"
                className={input}
              />
            </label>
          ))}
        </div>
        <p className="mt-2 text-[11px] text-muted">10-digit Indian numbers get +91 added automatically.</p>
      </div>

      {ALERTS.map((a) => {
        const c = config[a.key]
        const tpl = templates.find((t) => t.name === c.template)
        return (
          <div key={a.key} className="rounded-card border border-border bg-card p-5">
            <div className="mb-1 flex items-center gap-2">
              <h3 className="font-semibold text-fg">{a.label}</h3>
              <label className="ml-auto flex items-center gap-2 text-sm text-fg">
                <input type="checkbox" checked={c.enabled} onChange={(e) => setAlert(a.key, { enabled: e.target.checked })} />
                On
              </label>
            </div>
            <p className="mb-3 text-xs text-muted">{a.hint}</p>
            <select value={c.template} onChange={(e) => setAlert(a.key, { template: e.target.value })} className={input}>
              <option value="">Choose an approved template…</option>
              {templates.map((t) => (
                <option key={t.name} value={t.name}>
                  {t.name}
                </option>
              ))}
              {c.template && !tpl && <option value={c.template}>{c.template} (not approved yet)</option>}
            </select>
            {tpl && <p className="mt-2 whitespace-pre-wrap rounded bg-card2 p-2 text-xs text-muted2">{tpl.body}</p>}
            <div className="mt-2 flex items-center gap-3">
              <p className="text-[11px] text-muted">Filled in as: {a.vars}</p>
              <button
                onClick={() => test(a.key)}
                className="ml-auto rounded-md border border-border px-3 py-1 text-xs text-muted2 hover:text-fg"
              >
                Send test
              </button>
            </div>
          </div>
        )
      })}

      <div className="flex items-center gap-3">
        <button
          onClick={save}
          disabled={saving}
          className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save Counsellor Alerts'}
        </button>
        {message && <span className="text-sm text-green-500">{message}</span>}
        {error && <span className="text-sm text-red-400">{error}</span>}
      </div>
    </div>
  )
}
