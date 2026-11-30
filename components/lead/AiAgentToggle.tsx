// path: components/lead/AiAgentToggle.tsx
'use client'

import { useEffect, useState } from 'react'
import { Bot } from 'lucide-react'

// Local Octo only: shows whether the WhatsApp AI agent is answering this
// lead, with a Pause / Resume button. Renders nothing when the agent is off
// or not available.
export default function AiAgentToggle({ leadId }: { leadId: string }) {
  const [state, setState] = useState<{ available: boolean; enabled: boolean; paused: boolean } | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    fetch(`/api/leads/${leadId}/ai-agent`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setState(d))
      .catch(() => {})
  }, [leadId])

  if (!state?.available || !state.enabled) return null

  async function toggle() {
    setBusy(true)
    try {
      const res = await fetch(`/api/leads/${leadId}/ai-agent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paused: !state!.paused }),
      })
      const b = await res.json().catch(() => ({}))
      if (res.ok) setState((s) => (s ? { ...s, paused: !!b.paused } : s))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mb-3 flex items-center gap-2 rounded-md border border-border bg-card2 px-3 py-2 text-sm">
      <Bot size={15} className={state.paused ? 'text-muted' : 'text-blue-500'} />
      <span className="text-fg">{state.paused ? 'AI agent paused for this lead' : 'AI agent is replying to this lead'}</span>
      <button
        onClick={toggle}
        disabled={busy}
        className="ml-auto rounded-md border border-border px-3 py-1 text-xs text-muted2 hover:text-fg disabled:opacity-50"
      >
        {state.paused ? 'Resume AI' : 'Pause AI'}
      </button>
    </div>
  )
}
