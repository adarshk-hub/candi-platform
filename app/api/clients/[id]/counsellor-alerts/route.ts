// path: app/api/clients/[id]/counsellor-alerts/route.ts
// Local Octo only — Settings > Counsellor Alerts: two alert numbers and the
// template for the new-lead and booking alerts. See lib/counsellorAlerts.ts.
//   GET   — { available, config, waTemplates }
//   PATCH { config } — save
//   POST  { kind } — send a test alert to the saved numbers
import { NextRequest, NextResponse } from 'next/server'
import { query } from '@/lib/db'
import { getSession } from '@/lib/auth'
import { canEditSection } from '@/lib/settingsSections'
import { handleWriteError } from '@/lib/apiError'
import { logSettingsActivity } from '@/lib/settingsActivityLog'
import { isLocalOcto } from '@/lib/localOcto'
import { extractVariableTokens } from '@/components/whatsapp/variableFields'
import {
  getLocalOctoAlertConfig,
  normalizePhone,
  notifyBooking,
  notifyNewLead,
  type LocalOctoAlertConfig,
} from '@/lib/counsellorAlerts'

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const session = getSession(req)
  if (!canEditSection(session, params.id, 'counsellor_alerts')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (!isLocalOcto(params.id)) return NextResponse.json({ available: false })
  const config = await getLocalOctoAlertConfig(params.id)
  const rows = await query<{ name: string; components: any }>(
    `SELECT name, components FROM wa_templates WHERE client_id = $1 AND status = 'approved' ORDER BY name`,
    [params.id]
  ).catch(() => [])
  const waTemplates = rows.map((t) => {
    const comps = Array.isArray(t.components) ? t.components : []
    const body = comps.find((c: any) => String(c.type || '').toUpperCase() === 'BODY')?.text || ''
    return { name: t.name, body, variables: extractVariableTokens(body).length }
  })
  return NextResponse.json({ available: true, config, waTemplates })
}

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const session = getSession(req)
  if (!canEditSection(session, params.id, 'counsellor_alerts')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (!isLocalOcto(params.id)) return NextResponse.json({ error: 'Not available.' }, { status: 400 })
  const c = (await req.json().catch(() => ({})))?.config || {}
  const numbers: string[] = (Array.isArray(c.numbers) ? c.numbers : [])
    .map((n: any) => String(n || '').trim())
    .filter(Boolean)
    .slice(0, 2)
  for (const n of numbers) {
    const d = normalizePhone(n)
    if (d.length < 11 || d.length > 15) return NextResponse.json({ error: `"${n}" is not a valid phone number.` }, { status: 400 })
  }
  const alert = (a: any) => ({ enabled: !!a?.enabled, template: String(a?.template || '').slice(0, 200) })
  const config: LocalOctoAlertConfig = { numbers, new_lead: alert(c.new_lead), booking: alert(c.booking) }
  try {
    await query('UPDATE clients SET counsellor_alert_config = $1 WHERE id = $2', [JSON.stringify(config), params.id])
    await logSettingsActivity(params.id, session, 'Counsellor Alerts', 'Counsellor alert numbers / templates updated')
    return NextResponse.json({ config })
  } catch (err: any) {
    return handleWriteError(err)
  }
}

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const session = getSession(req)
  if (!canEditSection(session, params.id, 'counsellor_alerts')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if (!isLocalOcto(params.id)) return NextResponse.json({ error: 'Not available.' }, { status: 400 })
  const kind = (await req.json().catch(() => ({})))?.kind
  if (kind === 'booking') {
    await notifyBooking({ clientId: params.id, leadName: 'Test Lead', kind: 'call', when: 'Today, 4:00 pm' })
  } else {
    await notifyNewLead({ clientId: params.id, leadName: 'Test Lead', phone: '919999999999', source: 'Test' })
  }
  return NextResponse.json({ ok: true })
}
