// path: app/api/leads/[id]/remarks/route.ts
// Local Octo only. The lead's own remark — free text typed straight into the Remarks column
// of the leads table. PATCH { remarks } — empty clears it. Each change is
// also noted in the lead's history.
import { NextRequest, NextResponse } from 'next/server'
import { query } from '@/lib/db'
import { getSession } from '@/lib/auth'
import { assertLeadAccess } from '@/lib/leadAccess'
import { handleWriteError } from '@/lib/apiError'
import { isLocalOcto } from '@/lib/localOcto'

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const session = getSession(req)
  const access = await assertLeadAccess(session, params.id)
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })
  if (!isLocalOcto(access.lead.client_id)) return NextResponse.json({ error: 'Not available.' }, { status: 400 })

  const b = await req.json().catch(() => ({}))
  const remarks = String(b?.remarks ?? '').trim().slice(0, 2000)
  try {
    const [row] = await query<{ remarks: string | null }>(
      'UPDATE leads SET remarks = $1 WHERE id = $2 RETURNING remarks',
      [remarks || null, params.id]
    )
    await query(
      `INSERT INTO activity_log (lead_id, activity_type, title, description, actor_id)
       VALUES ($1, 'system', 'Remark Updated', $2, $3)`,
      [params.id, remarks ? `Remark: "${remarks}"` : 'Remark cleared.', session!.id]
    ).catch(() => {})
    return NextResponse.json({ remarks: row?.remarks ?? null })
  } catch (err: any) {
    return handleWriteError(err)
  }
}
