// =====================================================================
// Supabase Edge Function: notify-case
// 의료사고 / 고객불만 / 초도불량 서비스 건, 고객불만·MR 문서 접수 시 지정한 사람에게 알림 메일을 보냅니다.
// * { doc_id } 로 호출 → 고객불만 문서 등록, MR 접수(작성중 제외) 시 1회 메일 + doc_notifications 기록
//
// * 포털 화면이 서비스 건을 저장한 뒤 { case_id } 로 호출 → 이 함수가 DB를 직접 확인해서
//   - 고객불만 연계(link_complaint) 인데 아직 알림 안 보낸 건 → 메일 + case_notifications 기록
//   - 초도불량(early_failure) 인데 아직 알림 안 보낸 건     → 메일 + case_notifications 기록
//   (같은 건에 같은 알림이 두 번 가지 않음)
// * { test: true } 로 호출하면 테스트 메일 1통만 보냄 (관리자 설정 화면의 버튼)
// * 메일 발송: Resend (https://resend.com, 무료 하루 100통)
//
// 필요한 Secret (Supabase 대시보드 > Edge Functions > Secrets)
//   RESEND_API_KEY  (필수) Resend 에서 발급한 API 키
//   NOTIFY_TO       (선택) 받는 사람, 쉼표로 여러 명 — 기본값 schong@mek-ics.com
//   NOTIFY_FROM     (선택) 보내는 사람 — 기본값 Resend 테스트 주소
//                   ※ 회사 도메인(@mek-ics.com)으로 보내고 받는 사람을 늘리려면
//                     Resend 에서 도메인 인증(IT의 DNS 설정)이 필요합니다.
//   PORTAL_URL      (선택) 포털 주소 — 기본값 GitHub Pages 주소
// =====================================================================
import { createClient } from 'npm:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { ...cors, 'Content-Type': 'application/json' } })

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

function mailHtml(o: { badge: string; color: string; title: string; rows: [string, string][]; link: string; note?: string }) {
  const rows = o.rows.map(([k, v]) => `<tr><td style="padding:8px 12px;background:#f1f5f9;font-weight:bold;width:120px;border:1px solid #e2e8f0">${esc(k)}</td><td style="padding:8px 12px;border:1px solid #e2e8f0">${esc(v || '-')}</td></tr>`).join('')
  return `<!DOCTYPE html><html><body style="margin:0;background:#f8fafc;font-family:'Malgun Gothic',Arial,sans-serif;color:#0f172a">
  <div style="max-width:600px;margin:0 auto;padding:24px">
    <div style="background:#1e3a8a;color:#fff;padding:16px 20px;border-radius:10px 10px 0 0;font-weight:bold">MEKICS Service Portal</div>
    <div style="background:#fff;padding:20px;border:1px solid #e2e8f0;border-top:0;border-radius:0 0 10px 10px">
      <span style="display:inline-block;background:${o.color};color:#fff;font-size:12px;font-weight:bold;padding:4px 10px;border-radius:999px">${esc(o.badge)}</span>
      <h2 style="margin:12px 0 16px;font-size:18px">${esc(o.title)}</h2>
      <table style="width:100%;border-collapse:collapse;font-size:13px">${rows}</table>
      ${o.note ? `<p style="font-size:12px;color:#64748b;margin:14px 0 0">${esc(o.note)}</p>` : ''}
      <div style="text-align:center;margin:22px 0 6px">
        <a href="${esc(o.link)}" style="display:inline-block;background:#2563eb;color:#fff;text-decoration:none;font-weight:bold;padding:12px 28px;border-radius:8px">포털에서 보기</a>
      </div>
      <p style="font-size:11px;color:#94a3b8;text-align:center;margin:12px 0 0">포털 로그인 후 해당 서비스 레포트가 바로 열립니다. 이 메일은 자동 발송되었습니다.</p>
    </div>
  </div></body></html>`
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const url = Deno.env.get('SUPABASE_URL')!
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    const apiKey = Deno.env.get('RESEND_API_KEY') || ''
    const to = (Deno.env.get('NOTIFY_TO') || 'schong@mek-ics.com').split(',').map(s => s.trim()).filter(Boolean)
    const from = Deno.env.get('NOTIFY_FROM') || 'MEKICS Service Portal <onboarding@resend.dev>'
    const portal = (Deno.env.get('PORTAL_URL') || 'https://scotthong-mek.github.io/MEKICS-Service-Portal/').replace(/\/?$/, '/')

    // 1) 로그인한 포털 사용자만
    const asCaller = createClient(url, anonKey, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
    const { data: { user } } = await asCaller.auth.getUser()
    if (!user) return json({ success: false, message: '로그인이 필요합니다.' })
    if (!apiKey) return json({ success: false, message: '메일 발송 키(RESEND_API_KEY)가 아직 설정되지 않았습니다.' })

    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
    const send = async (subject: string, html: string) => {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to, subject, html }),
      })
      if (!r.ok) throw new Error(`메일 발송 실패 (${r.status}): ${await r.text()}`)
    }

    const body = await req.json().catch(() => ({}))

    // 2) 테스트 메일
    if (body.test) {
      const { data: me } = await admin.from('profiles').select('role, full_name').eq('user_id', user.id).maybeSingle()
      if (me?.role !== 'hq_admin') return json({ success: false, message: '테스트 메일은 관리자만 보낼 수 있습니다.' })
      await send('[MEKICS 포털] 알림 메일 테스트', mailHtml({
        badge: '테스트', color: '#64748b', title: '알림 메일이 정상적으로 도착했습니다',
        rows: [['보낸 사람', me?.full_name || user.email || ''], ['받는 사람', to.join(', ')], ['발송 시각', new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })]],
        link: portal,
        note: '실제 알림은 의료사고·고객불만·초도불량 서비스 건, 고객불만·MR 접수 시 발송됩니다.',
      }))
      return json({ success: true, sent: ['test'], to })
    }

    // 3) 고객불만 / MR 문서 접수 알림
    if (body.doc_id) {
      const { data: doc } = await admin.from('linked_docs').select('*').eq('id', String(body.doc_id)).maybeSingle()
      if (!doc) return json({ success: false, message: '문서를 찾을 수 없습니다.' })
      // 알림 기능 도입 전 문서, 작성 중인 MR 은 제외
      if (String(doc.created_at || '') < '2026-12-04T08:00:00Z') return json({ success: true, sent: [], skipped: 'before-launch' })
      const kind = doc.doc_type === 'mr' ? 'mr' : 'complaint'
      if (kind === 'mr' && (doc.status === '작성중' || !String(doc.title || '').trim())) return json({ success: true, sent: [], skipped: 'draft' })
      const { error: markErr } = await admin.from('doc_notifications').insert({ doc_id: doc.id, kind, sent_to: to.join(', ') })
      if (markErr) return json({ success: true, sent: [] })   // 이미 보낸 문서
      const { count } = await admin.from('service_case_links').select('case_id', { count: 'exact', head: true }).eq('doc_id', doc.id)
      const isMr = kind === 'mr'
      try {
        await send(`[MEKICS 포털] ${isMr ? 'MR 접수' : '고객불만 접수'} - ${doc.doc_no || ''} ${doc.title || ''}`.trim(), mailHtml({
          badge: isMr ? 'MR 접수' : '고객불만 접수', color: isMr ? '#7c3aed' : '#e11d48',
          title: isMr ? 'MR(Modification Request)이 접수되었습니다.' : '고객불만이 접수되었습니다.',
          rows: [
            [isMr ? 'MR 번호' : '고객불만 접수번호', doc.doc_no || ''], ['제목', doc.title || ''], ['상태', doc.status || ''],
            ['일자', doc.doc_date || String(doc.created_at || '').slice(0, 10)], ['작성자', doc.form?.writer_name || ''],
            ['내용', doc.summary || doc.form?.content || ''], ['연계 서비스 건', `${count || 0}건`],
          ],
          link: `${portal}?doc=${encodeURIComponent(doc.id)}`,
          note: isMr ? 'MR은 월요일 품질회의에서 검토합니다.' : '고객불만 건은 경영대리인(품질책임자)에게 보고합니다.',
        }))
      } catch (e) {
        await admin.from('doc_notifications').delete().eq('doc_id', doc.id).eq('kind', kind)
        throw e
      }
      return json({ success: true, sent: [kind] })
    }

    // 4) 서비스 건 알림
    const caseId = String(body.case_id || '')
    if (!caseId) return json({ success: false, message: 'case_id 가 없습니다.' })
    const { data: sc } = await admin.from('service_cases').select('*').eq('id', caseId).maybeSingle()
    if (!sc) return json({ success: false, message: '서비스 건을 찾을 수 없습니다.' })

    const sent: string[] = []
    // 알림 기능 도입(2026-12-04) 전에 접수된 기존 건은 수정해도 메일을 보내지 않음
    if (String(sc.created_at || '') < '2026-12-03T15:00:00Z') return json({ success: true, sent, skipped: 'before-launch' })
    const { data: done } = await admin.from('case_notifications').select('kind').eq('case_id', sc.id)
    const already = new Set((done || []).map((d: any) => d.kind))
    const wantComplaint = (sc.link_complaint || sc.mek_category === 'complaint') && !already.has('complaint')
    const wantVig = sc.mek_category === 'vigilance' && !already.has('vigilance')
    const wantEf = sc.early_failure && !already.has('early_failure')
    const mark = async (kind: string) => {
      const { error } = await admin.from('case_notifications').insert({ case_id: sc.id, kind, sent_to: to.join(', ') })
      return !error   // 동시에 두 번 호출된 경우 먼저 기록한 쪽만 발송
    }
    const unmark = (kind: string) => admin.from('case_notifications').delete().eq('case_id', sc.id).eq('kind', kind)
    const sendOnce = async (kind: string, subject: string, html: string) => {
      if (!(await mark(kind))) return
      try { await send(subject, html); sent.push(kind) }
      catch (e) { await unmark(kind); throw e }   // 발송 실패 → 기록 지움 (다음 저장 때 다시 시도)
    }
    if (!wantComplaint && !wantEf && !wantVig) return json({ success: true, sent })

    let dealerName = ''
    if (sc.dealer_code) {
      const { data: d } = await admin.from('dealers').select('name').eq('code', sc.dealer_code).maybeSingle()
      dealerName = d?.name ? `${d.name} (${sc.dealer_code})` : sc.dealer_code
    }
    let shipDate = ''
    if (sc.serial_number) {
      const { data: eq } = await admin.from('equipments').select('shipment_date').eq('serial_number', sc.serial_number).maybeSingle()
      shipDate = eq?.shipment_date || ''
    }
    const link = `${portal}?case=${encodeURIComponent(sc.id)}`
    const base: [string, string][] = [
      ['접수번호', sc.case_number || ''], ['접수일', String(sc.created_at || '').slice(0, 10)],
      ['시리얼 / 모델', `${sc.serial_number || '-'} / ${sc.product_model || '-'}`],
      ['대리점', dealerName], ['국가코드', sc.country_code || ''], ['병원명', sc.hospital_name || ''],
      ['증상', sc.symptom || sc.issue_description || ''],
    ]

    if (wantVig) {
      await sendOnce('vigilance', `[MEKICS 포털][긴급] 의료사고(부작용) 접수 - ${sc.serial_number || ''} (${sc.case_number || ''})`, mailHtml({
        badge: '의료사고', color: '#b91c1c', title: '의료사고(Vigilance/부작용) 건이 접수되었습니다.',
        rows: [...base, ['환자 상태 의료진 의견', sc.medical_opinion || ''], ['문서번호', sc.mek_doc_no || '']], link,
        note: '부작용 보고 등 안정성 정보 관리 절차(MQP-822)에 따라 경영대리인(품질책임자)에게 보고해 주세요.',
      }))
    }
    if (wantEf) {
      await sendOnce('early_failure', `[MEKICS 포털] 초도불량 판정 요청 - ${sc.serial_number || ''} (${sc.case_number || ''})`, mailHtml({
        badge: '초도불량', color: '#d97706', title: '초도불량 건이 접수되었습니다. QA 판정을 부탁드립니다.',
        rows: [...base, ['출고일', shipDate]], link,
      }))
    }
    if (wantComplaint) {
      await sendOnce('complaint', `[MEKICS 포털] 고객불만 연계 건 - ${sc.serial_number || ''} (${sc.case_number || ''})`, mailHtml({
        badge: '고객불만', color: '#e11d48', title: '고객불만 서비스 건이 등록되었습니다.',
        rows: [...base, ['고객불만 접수번호', sc.complaint_ref || sc.mek_doc_no || '']], link,
        note: '고객불만 건은 경영대리인(품질책임자)에게 보고합니다.',
      }))
    }
    return json({ success: true, sent })
  } catch (e) {
    return json({ success: false, message: e instanceof Error ? e.message : String(e) })
  }
})
