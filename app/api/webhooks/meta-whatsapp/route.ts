// path: app/api/webhooks/meta-whatsapp/route.ts
import { NextRequest, NextResponse } from 'next/server'
import { waitUntil } from '@vercel/functions'
import { startWelcomeOrAsk } from '@/lib/welcomeMessage'
import { queryAsClient, centralQuery } from '@/lib/db'
import { findOrCreateLead } from '@/lib/leadIntake'
import { verifySignature } from '@/lib/metaLeadAds'
import { createNotification } from '@/lib/notifications'

// Meta's one-time subscription handshake for the WhatsApp Business
// Account's webhook — same pattern as /api/webhooks/meta-leads, but this
// is a separate endpoint because WhatsApp and Lead Ads are subscribed as
// independent webhook fields in the Meta App dashboard.
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  const mode = sp.get('hub.mode')
  const token = sp.get('hub.verify_token')
  const challenge = sp.get('hub.challenge')

  const expectedToken = process.env.WEBHOOK_VERIFY_TOKEN
  if (mode === 'subscribe' && expectedToken && token === expectedToken) {
    return new NextResponse(challenge, { status: 200 })
  }
  return NextResponse.json({ error: 'Verification failed' }, { status: 403 })
}

// One shared webhook URL handles every client's WABA — Meta posts to a
// single App-level endpoint regardless of how many phone numbers are
// subscribed under it, so routing to the right client happens per-message
// via metadata.phone_number_id (see clients.meta_whatsapp_phone_number_id).
export async function POST(req: NextRequest) {
  const rawBody = await req.text()
  const signature = req.headers.get('x-hub-signature-256')

  if (!verifySignature(rawBody, signature)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  // Local Octo sends from the same WhatsApp number, and Meta allows only
  // one webhook URL per app, so Local Octo's replies (button taps, STOP,
  // delivery updates) arrive here. Pass an unchanged copy on — same raw
  // body and signature header, so Local Octo can verify it with the same
  // app secret. Runs in the background and never affects this handler.
  const forwardUrl = process.env.LOCAL_OCTO_WEBHOOK_URL
  if (forwardUrl) {
    waitUntil(
      fetch(forwardUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(signature ? { 'x-hub-signature-256': signature } : {}),
        },
        body: rawBody,
        signal: AbortSignal.timeout(10000),
      })
        .then((r) => {
          if (!r.ok) console.error(`[meta-whatsapp webhook] Local Octo forward returned ${r.status}`)
        })
        .catch((err) => console.error('[meta-whatsapp webhook] Local Octo forward failed', err))
    )
  }

  const payload = JSON.parse(rawBody)
  const results: any[] = []

  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      // Template approval/rejection is a WABA-level event (keyed by
      // entry.id = the WABA ID), not tied to a phone_number_id like
      // message events are — handled separately below.
      if (change.field === 'message_template_status_update') {
        results.push(await handleTemplateStatusUpdate(entry.id, change.value || {}))
        continue
      }

      // Meta can reclassify a template's category (e.g. Utility →
      // Marketing) during or after review, independent of approval status
      // — this is a genuinely separate event type from the one above, and
      // was previously not handled at all, meaning a reclassified
      // template's stored category silently went stale. That matters
      // beyond just display: wallet debits are priced per category (see
      // lib/waCreditRates.ts), so a stale category could mean billing at
      // the wrong rate for a template Meta has since recategorized.
      if (change.field === 'message_template_category_update') {
        results.push(await handleTemplateCategoryUpdate(entry.id, change.value || {}))
        continue
      }

      if (change.field !== 'messages') continue
      const value = change.value || {}
      const phoneNumberId = value.metadata?.phone_number_id

      // Central registry lookup — there's no session on an incoming
      // webhook to infer a client from; this IS what figures out which
      // client the message belongs to.
      const client = phoneNumberId
        ? (await centralQuery('SELECT id FROM clients WHERE meta_whatsapp_phone_number_id = $1', [phoneNumberId]))[0]
        : null

      if (!client) {
        results.push({ phoneNumberId, error: 'No client mapped to this WhatsApp phone_number_id' })
        continue
      }

      for (const msg of value.messages || []) {
        // A tap on a Local Octo template button (payload "lo|...") belongs
        // to Local Octo, which gets it through the forward above. Don't
        // turn it into a Candi lead or send it Candi's welcome.
        if (String(msg.button?.payload || '').startsWith('lo|')) {
          results.push({ wamid: msg.id, skipped: true, reason: 'Local Octo button tap' })
          continue
        }
        results.push(await handleInboundMessage(client.id, msg))
      }

      for (const status of value.statuses || []) {
        results.push(await handleStatusUpdate(client.id, status))
      }
    }
  }

  return NextResponse.json({ ok: true, results })
}

async function handleInboundMessage(clientId: string, msg: any) {
  const from: string = msg.from
  const wamid: string = msg.id
  const text: string = msg.text?.body || msg[msg.type]?.caption || ''
  const timestamp = msg.timestamp ? new Date(Number(msg.timestamp) * 1000) : new Date()

  const { lead, created, duplicate } = await findOrCreateLead({
    clientId,
    fullName: `WhatsApp Lead ${from.slice(-4)}`,
    whatsappNumber: from,
    source: 'facebook',
    entryType: 'whatsapp_ctc',
    externalRef: `meta_wa:${wamid}`,
    rawPayload: msg,
  })

  const msgRows = await queryAsClient(
    clientId,
    `INSERT INTO whatsapp_messages
       (lead_id, direction, message_type, body, status, wamid, external_message_id, raw_payload, created_at)
     VALUES ($1, 'inbound', 'session', $2, 'delivered', $3, $3, $4, $5)
     ON CONFLICT (external_message_id) DO NOTHING
     RETURNING id`,
    [lead.id, text, wamid, JSON.stringify(msg), timestamp]
  )

  // msgRows is empty when ON CONFLICT DO NOTHING swallowed a retried
  // delivery of a message we already stored — notifying there would ring
  // the bell twice for one parent message.
  if (msgRows.length > 0) {
    await applyReplyScoreBonus(clientId, lead.id)
    await createNotification({
      clientId,
      leadId: lead.id,
      type: 'wa_message',
      body: text,
    })
  }

  // A brand-new lead from a click-to-WhatsApp chat gets the same Day 0
  // welcome as manual, Meta-form and landing-page leads.
  if (created) {
    waitUntil(
      startWelcomeOrAsk(clientId, lead.id).catch((err) =>
        console.error(`[meta-whatsapp webhook] welcome handling threw for lead ${lead.id}`, err)
      )
    )
  }

  return { leadId: lead.id, created, duplicate, wamid }
}

// Reply-tier scoring: if this lead has an active/recent sequence, base the
// bonus on elapsed time since that sequence's Day 0 send (per spec); if
// there's no sequence (e.g. reply to a manual message), fall back to
// "reply within 1hr of last outbound" the way the Aisensy path worked.
async function applyReplyScoreBonus(clientId: string, leadId: string): Promise<void> {
  const lead = (await queryAsClient(clientId, 'SELECT wa_sequence_id, engagement_score FROM leads WHERE id = $1', [leadId]))[0]
  if (!lead) return

  let day0SentAt: string | null = null
  if (lead.wa_sequence_id) {
    const day0 = (
      await queryAsClient(
        clientId,
        `SELECT sent_at FROM wa_sequence_messages WHERE sequence_id = $1 AND day_number = 0 AND status = 'sent'`,
        [lead.wa_sequence_id]
      )
    )[0]
    day0SentAt = day0?.sent_at || null
  }

  if (!day0SentAt) {
    const lastOutbound = (
      await queryAsClient(
        clientId,
        `SELECT created_at FROM whatsapp_messages
         WHERE lead_id = $1 AND direction = 'outbound'
         ORDER BY created_at DESC LIMIT 1`,
        [leadId]
      )
    )[0]
    day0SentAt = lastOutbound?.created_at || null
  }

  if (!day0SentAt) return

  const elapsedMs = Date.now() - new Date(day0SentAt).getTime()
  const oneHour = 60 * 60 * 1000
  const twentyFourHours = 24 * oneHour

  let bonus = 0
  let label = ''
  if (elapsedMs <= oneHour) {
    bonus = 2
    label = 'Replied within 1 hour of Day 0 — engagement +2.'
  } else if (elapsedMs <= twentyFourHours) {
    bonus = 1
    label = 'Replied within 24 hours of Day 0 — engagement +1.'
  } else {
    return
  }

  await queryAsClient(clientId, 'UPDATE leads SET engagement_score = LEAST(3, engagement_score + $1) WHERE id = $2', [
    bonus,
    leadId,
  ])
  await queryAsClient(
    clientId,
    `INSERT INTO activity_log (lead_id, activity_type, title, description)
     VALUES ($1, 'system', 'Engagement Score Updated', $2)`,
    [leadId, label]
  )

  // Recalculate tier — if urgency + program_fit + engagement now clears
  // the hot threshold, flip lead_tier so Kanban/list views reflect it
  // immediately rather than waiting for the next full recompute.
  const scored = (
    await queryAsClient(
      clientId,
      `SELECT urgency_score, program_fit_score, engagement_score FROM leads WHERE id = $1`,
      [leadId]
    )
  )[0]
  if (scored) {
    const total = (scored.urgency_score || 0) + (scored.program_fit_score || 0) + (scored.engagement_score || 0)
    if (total >= 6) {
      await queryAsClient(clientId, `UPDATE leads SET lead_tier = 'hot' WHERE id = $1`, [leadId])
    }
  }
}

async function handleStatusUpdate(clientId: string, status: any) {
  const wamid: string = status.id
  const newStatus: string = status.status // sent | delivered | read | failed

  const validStatuses = ['sent', 'delivered', 'read', 'failed']
  if (!validStatuses.includes(newStatus)) {
    return { wamid, skipped: true, reason: `unrecognized status ${newStatus}` }
  }

  // Meta sends the reason alongside a failed status (number not on
  // WhatsApp, template paused, and so on). Without keeping it, the thread
  // can only show a red icon on a message whose own text says "sent",
  // which reads as a contradiction and sends people to Meta's dashboard
  // for an answer that arrived here in the first place.
  const failureReason =
    newStatus === 'failed' && Array.isArray(status.errors) && status.errors.length > 0
      ? [status.errors[0].title, status.errors[0].error_data?.details, status.errors[0].message]
          .filter(Boolean)
          .join(' — ')
      : null

  const rows = await queryAsClient(
    clientId,
    `UPDATE whatsapp_messages
        SET status = $1,
            body = CASE
                     WHEN $3::text IS NULL THEN body
                     ELSE regexp_replace(body, ' template sent\\.$', ' template failed: ') || $3::text
                   END
      WHERE wamid = $2 OR external_message_id = $2
      RETURNING id, lead_id`,
    [newStatus, wamid, failureReason]
  )

  await queryAsClient(
    clientId,
    `UPDATE wa_sequence_messages SET status = CASE WHEN $1 = 'failed' THEN 'failed' ELSE status END WHERE wamid = $2`,
    [newStatus, wamid]
  )

  if (rows.length === 0) {
    return { wamid, updated: false }
  }
  return { wamid, updated: true, leadId: rows[0].lead_id }
}

// Pushes template approval/rejection into wa_templates the moment Meta
// decides it — this is what makes the Templates table in Settings show
// "approved" in real time instead of only after someone clicks "Check
// availability" (app/api/templates/sync/[clientId], still kept as a
// manual backup/backfill path in case this webhook is ever missed).
//
// Meta's event values are a wider set than our own status column
// supports (APPROVED, REJECTED, PENDING, PENDING_DELETION, IN_APPEAL,
// PAUSED, DISABLED, FLAGGED...) — wa_templates.status only has
// pending/approved/rejected (see scripts/meta-whatsapp-migration.sql),
// so anything other than an explicit APPROVED/REJECTED collapses to
// 'pending' rather than widening the schema for states this app doesn't
// otherwise act on.
async function handleTemplateStatusUpdate(wabaId: string, value: any) {
  const event = String(value.event || '').toUpperCase()
  const templateName = value.message_template_name
  const metaTemplateId = value.message_template_id ? String(value.message_template_id) : null

  if (!templateName) {
    return { wabaId, skipped: true, reason: 'missing message_template_name' }
  }

  // Central registry lookup, same reasoning as the messages path above —
  // waba_id is mirrored onto the central clients row specifically so this
  // routing lookup works without needing a session (see
  // app/api/clients/[id]/whatsapp-config/route.ts).
  const client = (await centralQuery('SELECT id FROM clients WHERE waba_id = $1', [wabaId]))[0]
  if (!client) {
    return { wabaId, templateName, error: 'No client mapped to this WABA_id' }
  }

  let newStatus: 'pending' | 'approved' | 'rejected' = 'pending'
  if (event === 'APPROVED') newStatus = 'approved'
  else if (event === 'REJECTED') newStatus = 'rejected'

  const rejectionReason = event === 'REJECTED' ? value.reason || null : null

  const rows = await queryAsClient(
    client.id,
    `UPDATE wa_templates
     SET status = $1::varchar,
         rejection_reason = $2,
         meta_template_id = COALESCE($3, meta_template_id),
         approved_at = CASE WHEN $1::varchar = 'approved' THEN now() ELSE approved_at END
     WHERE client_id = $4 AND name = $5
     RETURNING id`,
    [newStatus, rejectionReason, metaTemplateId, client.id, templateName]
  )

  if (rows.length === 0) {
    return { wabaId, templateName, updated: false, reason: 'No matching wa_templates row for this client/name' }
  }
  return { wabaId, templateName, updated: true, status: newStatus }
}

// Meta can reclassify a template's category during or after review —
// separate from approval status, and previously not handled at all here
// (see the routing comment above). Fields per Meta's docs for this event:
// message_template_id, message_template_name, message_template_language,
// previous_category, new_category.
async function handleTemplateCategoryUpdate(wabaId: string, value: any) {
  const templateName = value.message_template_name
  const newCategory = value.new_category ? String(value.new_category).toUpperCase() : null
  const previousCategory = value.previous_category ? String(value.previous_category).toUpperCase() : null

  if (!templateName || !newCategory) {
    return { wabaId, skipped: true, reason: 'missing message_template_name or new_category' }
  }

  const client = (await centralQuery('SELECT id FROM clients WHERE waba_id = $1', [wabaId]))[0]
  if (!client) {
    return { wabaId, templateName, error: 'No client mapped to this WABA_id' }
  }

  const rows = await queryAsClient(
    client.id,
    `UPDATE wa_templates SET category = $1 WHERE client_id = $2 AND name = $3 RETURNING id`,
    [newCategory, client.id, templateName]
  )

  if (rows.length === 0) {
    return { wabaId, templateName, updated: false, reason: 'No matching wa_templates row for this client/name' }
  }
  return { wabaId, templateName, updated: true, previousCategory, newCategory }
}
