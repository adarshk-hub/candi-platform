// path: components/lead/LeadSlideOver.tsx
'use client'

import { useEffect, useState } from 'react'
import { leadNameLabels, isLocalOcto } from '@/lib/localOcto'
import { X, ClipboardList, History, CalendarDays, MessageCircle, MessageSquare, Mail, MapPin, Phone, Snowflake, MessagesSquare } from 'lucide-react'
import { clsx } from 'clsx'
import { Lead, SOURCE_LABEL } from '@/lib/types'
import { formatDateTime } from '@/lib/format'
import { useStages } from '@/lib/StagesContext'
import StagePill from './StagePill'
import StageMessagePrompt from './StageMessagePrompt'
import SmsStagePrompt from './SmsStagePrompt'
import EmailStagePrompt from './EmailStagePrompt'
import { ColdReasonValue } from './ColdReasonModal'
import ScoreAndSla from './ScoreAndSla'
import CounsellorAssign from './CounsellorAssign'
import InfoTab from './tabs/InfoTab'
import NextActionTab from './tabs/NextActionTab'
import HistoryTab from './tabs/HistoryTab'
import WhatsAppTab from './tabs/WhatsAppTab'
import SmsTab from './tabs/SmsTab'
import StageEmailTab from './tabs/StageEmailTab'
import AiAgentToggle from './AiAgentToggle'
import BookingsTab from './tabs/BookingsTab'
import CallLogTab from './tabs/CallLogTab'
import TagEditor from './TagEditor'
import { markLeadRead } from '@/lib/useNotifications'

type TabKey = 'info' | 'whatsapp' | 'sms' | 'email' | 'calls' | 'bookings' | 'nextaction' | 'history'

const TABS: { key: TabKey; label: string; icon: any }[] = [
  { key: 'info', label: 'Info', icon: ClipboardList },
  { key: 'whatsapp', label: 'WhatsApp', icon: MessageCircle },
  // Local Octo only (filtered where the tabs are drawn).
  { key: 'sms', label: 'SMS', icon: MessageSquare },
  { key: 'email', label: 'Email', icon: Mail },
  { key: 'calls', label: 'Call Log', icon: Phone },
  { key: 'bookings', label: 'Bookings', icon: MapPin },
  { key: 'nextaction', label: 'Next Action', icon: CalendarDays },
  { key: 'history', label: 'Remarks', icon: History },
]

// Local Octo: WhatsApp, SMS and Email sit under one Messaging tab (sub-tabs
// inside it), and there's no Call Log tab.
const MESSAGING: TabKey[] = ['whatsapp', 'sms', 'email']
const MESSAGING_SUBTABS: { key: TabKey; label: string; icon: any }[] = [
  { key: 'whatsapp', label: 'WhatsApp', icon: MessageCircle },
  { key: 'sms', label: 'SMS', icon: MessageSquare },
  { key: 'email', label: 'Email', icon: Mail },
]
const LOCAL_OCTO_TABS: { key: TabKey; label: string; icon: any }[] = [
  { key: 'info', label: 'Info', icon: ClipboardList },
  { key: 'whatsapp', label: 'Messaging', icon: MessagesSquare },
  { key: 'bookings', label: 'Bookings', icon: MapPin },
  { key: 'nextaction', label: 'Next Action', icon: CalendarDays },
  { key: 'history', label: 'Remarks', icon: History },
]

export default function LeadSlideOver({
  leadId,
  onClose,
  initialTab = 'info',
  initialBookingSub = 'call',
}: {
  leadId: string
  onClose: () => void
  // Lets a caller open straight onto the tab its link is about — the Next
  // Actions page's "Change" column, for instance, where landing on Info
  // meant a second click every time.
  initialTab?: TabKey
  // Which Bookings sub-tab (Call / Visit) to open on.
  initialBookingSub?: 'call' | 'visit'
}) {
  const { stageLabel: stageLabelLookup } = useStages()
  const [lead, setLead] = useState<Lead | null>(null)
  const [tab, setTab] = useState<TabKey>(initialTab)
  const [error, setError] = useState('')
  // Set after a successful stage change so the WhatsApp prompt can look up
  // whether that stage has a template attached.
  const [sentStage, setSentStage] = useState<string | null>(null)
  // Local Octo SMS prompt — shown after the WhatsApp prompt is finished.
  const [smsStage, setSmsStage] = useState<string | null>(null)
  // Local Octo email prompt — shown after the WhatsApp and SMS prompts.
  const [emailStage, setEmailStage] = useState<string | null>(null)

  function load() {
    fetch(`/api/leads/${leadId}`)
      .then((r) => r.json())
      .then(setLead)
  }

  useEffect(load, [leadId])

  // Viewing the WhatsApp tab counts as checking the messages, so clear the
  // lead's unread badge (and its bell entries) as soon as it's open.
  useEffect(() => {
    if (tab === 'whatsapp') markLeadRead(leadId)
  }, [tab, leadId])

  // StagePill collects the cold reason before calling this, so by the time we
  // get here the move is already complete as far as the user is concerned.
  // The server rejects a cold move with no reason, which is only reachable if
  // something goes wrong upstream — surfaced as a message rather than a
  // silent no-op.
  async function changeStage(next: string, coldReason?: ColdReasonValue) {
    if (!lead) return
    setError('')
    setLead({ ...lead, pipeline_stage: next })
    try {
      const res = await fetch(`/api/leads/${leadId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pipeline_stage: next,
          cold_reason: coldReason?.reason,
          cold_reason_note: coldReason?.note,
        }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        setError(body.error || 'Could not update the stage.')
      } else {
        setSentStage(next)
        setSmsStage(next)
        setEmailStage(next)
      }
    } finally {
      load() // reconcile with server truth whether the request succeeded or not
    }
  }

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div className="relative flex h-full w-full max-w-3xl flex-col overflow-y-auto bg-card shadow-2xl">
        {!lead ? (
          <div className="p-8 text-muted">Loading…</div>
        ) : (
          <>
            {sentStage && (
              <StageMessagePrompt
                leadId={lead.id}
                clientId={lead.client_id}
                leadName={lead.full_name}
                stageKey={sentStage}
                stageLabel={stageLabelLookup(sentStage, lead.client_id)}
                onDone={() => {
                  setSentStage(null)
                  load()
                }}
              />
            )}

            {smsStage && !sentStage && (
              <SmsStagePrompt
                leadId={lead.id}
                clientId={lead.client_id}
                leadName={lead.full_name}
                stageKey={smsStage}
                stageLabel={stageLabelLookup(smsStage, lead.client_id)}
                onDone={() => {
                  setSmsStage(null)
                  load()
                }}
              />
            )}

            {emailStage && !sentStage && !smsStage && (
              <EmailStagePrompt
                leadId={lead.id}
                clientId={lead.client_id}
                leadName={lead.full_name}
                stageKey={emailStage}
                stageLabel={stageLabelLookup(emailStage, lead.client_id)}
                onDone={() => {
                  setEmailStage(null)
                  load()
                }}
              />
            )}


            <div className="border-b border-border p-6">
              <div className="flex items-start justify-between">
                <div>
                  <h2 className="text-2xl font-bold text-fg">{lead.full_name}</h2>
                  <p className="mt-1 text-sm text-muted">Lead #{lead.lead_number}</p>
                  <p className="text-sm text-muted">Created {formatDateTime(lead.created_at)}</p>
                </div>
                <button onClick={onClose} className="text-muted2 hover:text-fg">
                  <X size={22} />
                </button>
              </div>

              <div className="mt-5 grid grid-cols-2 gap-6">
                <div className="space-y-3">
                  <div>
                    <p className="text-xs text-muted">{leadNameLabels(lead.client_id).parent || 'Lead Name'}</p>
                    <p className="text-fg">{lead.full_name}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted">{leadNameLabels(lead.client_id).child || 'Child Name'}</p>
                    <p className="text-fg">{lead.child_name || '—'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted">Phone</p>
                    <p className="text-fg">{lead.whatsapp_number}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted">Email</p>
                    <p className="text-fg">{lead.email || '—'}</p>
                  </div>
                </div>
                <div className="space-y-3 text-right">
                  <div className="flex items-center justify-end gap-2">
                    <StagePill stage={lead.pipeline_stage} clientId={lead.client_id} onChange={changeStage} />
                  </div>
                  <div>
                    <p className="text-xs text-muted">Source</p>
                    <p className="text-fg">{SOURCE_LABEL[lead.source] || lead.source}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted">Counsellor</p>
                    <CounsellorAssign
                      leadId={lead.id}
                      currentId={lead.assigned_counsellor_id}
                      currentName={lead.counsellor_name}
                      onChanged={load}
                    />
                  </div>
                </div>
              </div>

              {lead.cold_reason && (
                <div className="mt-4 flex items-start gap-2 rounded-card border border-border bg-card2 px-3 py-2 text-sm">
                  <Snowflake size={16} className="mt-0.5 shrink-0 text-blue-400" />
                  <p className="text-muted2">
                    <span className="font-medium text-fg">Cold: {lead.cold_reason}</span>
                    {lead.cold_reason_note ? ` — ${lead.cold_reason_note}` : ''}
                  </p>
                </div>
              )}

              {error && <p className="mt-3 text-sm text-red-400">{error}</p>}

              <div className="mt-4">
                <TagEditor leadId={lead.id} clientId={lead.client_id} />
              </div>
            </div>

            <ScoreAndSla lead={lead} />

            <div className="flex border-b border-border bg-card2">
              {(isLocalOcto(lead.client_id) ? LOCAL_OCTO_TABS : TABS.filter((t) => t.key !== 'sms' && t.key !== 'email')).map((t) => {
                // Local Octo's Messaging tab covers WhatsApp, SMS and Email.
                const active = t.key === 'whatsapp' && isLocalOcto(lead.client_id) ? MESSAGING.includes(tab) : tab === t.key
                return (
                  <button
                    key={t.key}
                    onClick={() => setTab(t.key)}
                    className={clsx(
                      'flex flex-1 items-center justify-center gap-2 border-b-2 py-4 text-sm font-medium',
                      active ? 'border-blue-500 text-fg' : 'border-transparent text-muted2 hover:text-fg'
                    )}
                  >
                    <t.icon size={16} />
                    {t.label}
                  </button>
                )
              })}
            </div>

            <div className="flex-1 p-6">
              {isLocalOcto(lead.client_id) && MESSAGING.includes(tab) && (
                <div className="mb-5 flex gap-1 border-b border-border">
                  {MESSAGING_SUBTABS.map((t) => (
                    <button
                      key={t.key}
                      onClick={() => setTab(t.key)}
                      className={clsx(
                        'flex items-center gap-2 border-b-2 px-4 py-2 text-sm font-medium',
                        tab === t.key ? 'border-blue-500 text-fg' : 'border-transparent text-muted2 hover:text-fg'
                      )}
                    >
                      <t.icon size={15} />
                      {t.label}
                    </button>
                  ))}
                </div>
              )}
              {tab === 'info' && <InfoTab lead={lead} onUpdated={load} />}
              {tab === 'whatsapp' && isLocalOcto(lead.client_id) && <AiAgentToggle leadId={lead.id} />}
              {tab === 'whatsapp' && (
               <WhatsAppTab
                  leadId={lead.id}
                  leadName={lead.full_name}
                  nurtureDay={lead.nurture_day}
                  nurturePaused={lead.nurture_paused}
                  onLeadChanged={load}
                />
              )}
              {tab === 'sms' && isLocalOcto(lead.client_id) && <SmsTab leadId={lead.id} />}
              {tab === 'email' && isLocalOcto(lead.client_id) && <StageEmailTab leadId={lead.id} />}
              {tab === 'calls' && !isLocalOcto(lead.client_id) && <CallLogTab leadId={lead.id} />}
              {tab === 'bookings' && <BookingsTab leadId={lead.id} initialSub={initialBookingSub} />}
              {tab === 'nextaction' && <NextActionTab leadId={lead.id} onChanged={load} />}
              {tab === 'history' && <HistoryTab leadId={lead.id} />}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
