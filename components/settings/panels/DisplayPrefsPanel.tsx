// path: components/settings/panels/DisplayPrefsPanel.tsx
'use client'

import { useEffect, useState } from 'react'
import { clsx } from 'clsx'
import { useRouter } from 'next/navigation'
import { Check } from 'lucide-react'
import { LEAD_COLUMNS, LeadColumnKey, resolveLeadColumns } from '@/lib/leadTableColumns'
import { isLocalOcto } from '@/lib/localOcto'

export default function DisplayPrefsPanel({ clientId }: { clientId: string }) {
  const router = useRouter()
  const [leadsPerPage, setLeadsPerPage] = useState(250)
  const [showLeadStatusTabs, setShowLeadStatusTabs] = useState(true)
  const [columns, setColumns] = useState<LeadColumnKey[]>(() => resolveLeadColumns(null))
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')

  useEffect(() => {
    setLoading(true)
    fetch(`/api/clients/${clientId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.leads_per_page) setLeadsPerPage(data.leads_per_page)
        if (data?.show_lead_status_tabs !== undefined) setShowLeadStatusTabs(!!data.show_lead_status_tabs)
        setColumns(resolveLeadColumns(data?.lead_table_columns))
        setLoading(false)
      })
      .catch(() => setLoading(false))
  }, [clientId])

  async function save() {
    setSaving(true)
    setError('')
    setStatus('')
    try {
      const res = await fetch(`/api/clients/${clientId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leadsPerPage, showLeadStatusTabs, leadTableColumns: columns }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        setError(body.error || 'Failed to save')
        return
      }
      setStatus('Saved.')
      // The sidebar's show/hide state comes from a server-rendered value
      // computed once in app/layout.tsx, not re-fetched on client-side
      // navigation — without this, the toggle would silently take effect
      // only after a manual browser reload, which feels broken even
      // though the save itself succeeded.
      router.refresh()
    } catch (err: any) {
      setError(err?.message || 'Network error — could not reach the server')
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <p className="text-muted">Loading…</p>

  return (
    <div className="rounded-card border border-border bg-card p-5">
      <h2 className="mb-4 text-lg font-bold text-fg">Leads Per Page</h2>
      <div className="mb-4 flex items-center gap-3">
        <select
          value={leadsPerPage}
          onChange={(e) => setLeadsPerPage(Number(e.target.value))}
          className="rounded-md border border-border bg-card2 px-3 py-2 text-sm text-fg outline-none focus:border-blue-500"
        >
          {[25, 50, 100, 250, 500, 1000].map((n) => (
            <option key={n} value={n}>
              {n} leads
            </option>
          ))}
        </select>
        <span className="text-sm text-muted2">Choose how many leads to display per page</span>
      </div>

      <div className="mb-4 border-t border-border pt-4">
        <label className="flex items-center gap-2.5">
          <input
            type="checkbox"
            checked={showLeadStatusTabs}
            onChange={(e) => setShowLeadStatusTabs(e.target.checked)}
            className="h-4 w-4"
          />
          <span className="text-sm text-fg">Show Lead / Visit / Enrolled / Cold tabs in the sidebar</span>
        </label>
        <p className="mt-1 pl-6 text-xs text-muted2">
          When off, these sub-links under "All Leads" are hidden for everyone at this institute — the leads
          themselves aren't affected, just the shortcut links.
        </p>
      </div>

      <div className="mb-4 border-t border-border pt-4">
        <h3 className="mb-1 text-sm font-semibold text-fg">Lead table columns</h3>
        <p className="mb-3 text-xs text-muted2">
          Which columns appear in the leads table, on All Leads and the Lead / Visit / Enrolled / Cold pages
          alike. Hiding a column only changes what's on screen — the data is still there, still searchable,
          and still shown when you open a lead.
        </p>

        <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
          {LEAD_COLUMNS.filter((col) => col.key !== 'remarks' || isLocalOcto(clientId)).map((col) => {
            const checked = columns.includes(col.key)
            return (
              <label
                key={col.key}
                className={clsx(
                  'flex items-start gap-2.5',
                  col.required ? 'cursor-not-allowed opacity-70' : 'cursor-pointer'
                )}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={col.required}
                  onChange={(e) =>
                    setColumns((prev) =>
                      e.target.checked ? [...prev, col.key] : prev.filter((k) => k !== col.key)
                    )
                  }
                  className="mt-0.5 h-4 w-4 accent-blue-600"
                />
                <span>
                  <span className="block text-sm text-fg">
                    {col.label}
                    {col.required && <span className="ml-1.5 text-xs text-muted">always shown</span>}
                  </span>
                  {col.hint && <span className="block text-xs text-muted2">{col.hint}</span>}
                </span>
              </label>
            )
          })}
        </div>

        {columns.length <= 2 && (
          <p className="mt-3 text-xs text-amber-400">
            With this few columns the table won't tell you much at a glance — you'll have to open each lead
            to see anything.
          </p>
        )}
      </div>

      {error && <p className="mb-3 text-sm text-red-400">{error}</p>}
      {status && <p className="mb-3 text-sm text-green-400">{status}</p>}

      <button
        onClick={save}
        disabled={saving}
        className="flex items-center gap-2 rounded-md bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-500 disabled:opacity-50"
      >
        <Check size={16} /> {saving ? 'Saving…' : 'Save Display Preferences'}
      </button>
    </div>
  )
}
