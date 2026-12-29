'use client'

// 📣 고객불만 (대리점 접수 → 본사 검토 → 필요 시 MR 진행)
//  - 대리점 계정 : 자기 대리점 고객불만만 조회 / 등록 (접수 상태일 때만 수정), 본사 처리 내용 확인
//  - 본사 계정   : 전체 조회, 대리점 대신 등록, 상태 / 처리 내용(대리점 공개) 입력,
//                  내부 검토 의견은 댓글(본사 전용), MR 연결 · MR 작성
//  - 초도불량은 고객불만의 한 유형: 시리얼 번호 필수, 교체 장비 S/N 기록
//  - 모든 고객불만은 품질보증그룹이 승인 / 반려 (권한은 DB 트리거에서도 확인)
//  - 번호는 DB 가 CC-YYMM-### 로 자동 부여

import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useLang } from '../lib/i18n'
import { CommentThread } from './Comments'
import { notifyDoc } from '../lib/notify'
import { HANDLED_MODELS } from './Dealers'
import { HospitalPicker } from './HospitalPicker'
import { isTempMrNo } from './MrForm'
import type { DocFile, LinkedDoc } from './LinkedDocs'

const BUCKET = 'linked-docs'
export const EARLY_FAILURE = '초도불량'
const EF_DAYS = 90   // 출고 후 90일 이내
export const COMPLAINT_CATEGORIES = [EARLY_FAILURE, '성능', '기능', '불편사항', '개선요청', '기타']
export const COMPLAINT_STATUSES = ['접수', '검토중', 'MR 진행', '조치완료', '종결']
const STATUS_CLS: Record<string, string> = {
  '접수': 'bg-amber-50 text-amber-700 border-amber-200',
  '검토중': 'bg-blue-50 text-blue-700 border-blue-200',
  'MR 진행': 'bg-violet-50 text-violet-700 border-violet-200',
  '조치완료': 'bg-emerald-50 text-emerald-700 border-emerald-200',
  '종결': 'bg-slate-100 text-slate-600 border-slate-200',
}
const fmtSize = (n: number) => n > 1048576 ? `${(n / 1048576).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`
const today = () => new Date().toISOString().slice(0, 10)

export function ComplaintStatusBadge({ status }: { status?: string | null }) {
  const { t } = useLang()
  const s = status || '접수'
  return <span className={`px-2 py-0.5 rounded text-[11px] font-bold border whitespace-nowrap ${STATUS_CLS[s] || STATUS_CLS['종결']}`}>{t(s)}</span>
}

const APPROVAL: Record<string, { label: string; cls: string }> = {
  pending: { label: 'QA 승인 대기', cls: 'bg-amber-50 text-amber-700 border-amber-300' },
  approved: { label: 'QA 승인', cls: 'bg-emerald-600 text-white border-emerald-600' },
  rejected: { label: 'QA 반려', cls: 'bg-rose-50 text-rose-700 border-rose-300' },
}
export function ApprovalBadge({ value }: { value?: string | null }) {
  const { t } = useLang()
  const a = APPROVAL[value || 'pending'] || APPROVAL.pending
  return <span className={`px-2 py-0.5 rounded text-[11px] font-bold border whitespace-nowrap ${a.cls}`}>{t(a.label)}</span>
}
const isEf = (d: any) => d?.form?.category === EARLY_FAILURE

const uploadFiles = async (docId: string, files: File[]): Promise<DocFile[]> => {
  const out: DocFile[] = []
  for (const f of files) {
    const ext = (f.name.split('.').pop() || 'bin').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8)
    const path = `${docId}/${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`
    const { error } = await supabase.storage.from(BUCKET).upload(path, f, { contentType: f.type || undefined })
    if (error) throw new Error(`${f.name}: ${error.message}`)
    out.push({ name: f.name, path, size: f.size, type: f.type })
  }
  return out
}

// ------------------------------------------------------------------
// 등록 / 수정
// ------------------------------------------------------------------
export function ComplaintEditorModal({ initial, isDealer, dealers, dealerCountries, myDealerCode, myName, onClose, onSaved }: {
  initial?: LinkedDoc | null; isDealer: boolean
  dealers: Record<string, string>; dealerCountries: Record<string, string>; myDealerCode?: string | null; myName: string
  onClose: () => void; onSaved: (d: LinkedDoc) => void
}) {
  const { t } = useLang()
  const f0 = initial?.form || {}
  const [form, setForm] = useState({
    title: initial?.title || '', summary: initial?.summary || '',
    doc_date: initial?.doc_date || today(),
    dealer_code: (initial as any)?.dealer_code || (isDealer ? myDealerCode || '' : ''),
    model: f0.model || '', serial_number: f0.serial_number || '', category: f0.category || '성능',
    hospital: f0.hospital || '', writer_name: f0.writer_name || myName, contact: f0.contact || '',
  })
  const [files, setFiles] = useState<DocFile[]>(initial?.files || [])
  const [newFiles, setNewFiles] = useState<File[]>([])
  const [removed, setRemoved] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [dealerQ, setDealerQ] = useState('')
  const ef = form.category === EARLY_FAILURE
  const [replacement, setReplacement] = useState(initial?.replacement_serial || '')
  // 초도불량: 시리얼의 출고일로 90일 이내인지 안내
  const [ship, setShip] = useState<{ sn: string; found: boolean; date: string | null } | null>(null)
  const sn = form.serial_number.trim().toUpperCase()
  useEffect(() => {
    if (!ef || sn.length < 8 || sn.includes(',')) { setShip(null); return }
    let alive = true
    const timer = setTimeout(async () => {
      const { data } = await supabase.from('equipments').select('shipment_date').eq('serial_number', sn).maybeSingle()
      if (alive) setShip({ sn, found: !!data, date: (data as any)?.shipment_date || null })
    }, 400)
    return () => { alive = false; clearTimeout(timer) }
  }, [ef, sn])
  const shipDays = ship?.date ? Math.floor((new Date(form.doc_date || today()).getTime() - new Date(ship.date).getTime()) / 86400000) : null
  const dealerOptions = useMemo(() => {
    const k = dealerQ.trim().toLowerCase()
    return Object.entries(dealers).filter(([c, n]) => !k || c.toLowerCase().includes(k) || String(n).toLowerCase().includes(k)).slice(0, 50)
  }, [dealers, dealerQ])

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.title.trim() || !form.summary.trim()) return alert(t('제목과 내용을 입력해 주세요.'))
    if (!isDealer && !form.dealer_code) return alert(t('대리점을 선택해 주세요.'))
    if (ef && (!sn || sn.includes(','))) return alert(t('초도불량은 시리얼 번호를 1대만 입력해 주세요. 여러 대면 한 대씩 접수합니다.'))
    if (ef && shipDays !== null && (shipDays < 0 || shipDays > EF_DAYS) && !confirm(t('출고 후 90일 이내인 장비가 아닙니다. 그래도 초도불량으로 접수하시겠습니까?'))) return
    setSaving(true)
    try {
      const country = dealerCountries[form.dealer_code] || f0.country || ''
      const base: any = {
        title: form.title.trim(), summary: form.summary.trim(), doc_date: form.doc_date || today(),
        form: { ...f0, model: form.model, serial_number: form.serial_number.trim().toUpperCase(), category: form.category,
          hospital: form.hospital.trim(), writer_name: form.writer_name.trim(), contact: form.contact.trim(), country },
      }
      if (!isDealer) { base.dealer_code = form.dealer_code; base.replacement_serial = ef ? replacement.trim().toUpperCase() || null : null }
      let id = initial?.id
      if (!id) {
        const { data, error } = await supabase.from('linked_docs').insert([{
          ...base, doc_type: 'complaint', doc_no: 'CC-자동', status: '접수', files: [],
          dealer_code: isDealer ? myDealerCode : form.dealer_code,
        }]).select().single()
        if (error) throw error
        id = data.id
      }
      const uploaded = await uploadFiles(id!, newFiles)
      if (removed.length) await supabase.storage.from(BUCKET).remove(removed)
      const { data, error } = await supabase.from('linked_docs').update({ ...base, files: [...files, ...uploaded] }).eq('id', id).select().single()
      if (error) throw error
      if (!initial) notifyDoc(id)
      onSaved(data as LinkedDoc)
    } catch (err: any) {
      alert(`${t('저장 실패')}: ${err.message}`)
    } finally {
      setSaving(false)
    }
  }

  const input = 'w-full border border-slate-300 rounded-lg px-3 py-2'
  return (
    <div className="fixed inset-0 bg-slate-900/60 flex items-center justify-center p-4 z-[70]">
      <form onSubmit={save} className="bg-white rounded-2xl w-[min(760px,96vw)] max-h-[92vh] overflow-y-auto p-6 space-y-4 text-sm shadow-2xl">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-black text-slate-800">{initial ? t('📣 고객불만 수정') : t('📣 고객불만 접수')}</h3>
          <button type="button" onClick={onClose} className="text-slate-500 hover:text-slate-900 border border-slate-200 rounded-lg px-3 py-1 text-sm font-bold">{t('닫기')} ✕</button>
        </div>
        <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg p-2.5">
          {t('제품 성능·기능 문제, 사용 중 불편사항, 개선 요청을 접수해 주세요. 본사에서 검토 후 처리 내용을 이 화면에서 안내드립니다.')}
        </p>
        <div className="grid grid-cols-2 gap-3">
          {!isDealer && (
            <div className="col-span-2">
              <label className="block font-bold text-slate-700 mb-1">{t('대리점')} *</label>
              <div className="flex gap-2">
                <input value={dealerQ} onChange={e => setDealerQ(e.target.value)} placeholder={t('대리점 검색')} className="w-40 border border-slate-300 rounded-lg px-3 py-2" />
                <select required value={form.dealer_code} onChange={e => setForm({ ...form, dealer_code: e.target.value })} className={input}>
                  <option value="">{t('선택')}</option>
                  {form.dealer_code && !dealerOptions.some(([c]) => c === form.dealer_code) && <option value={form.dealer_code}>{dealers[form.dealer_code] || form.dealer_code}</option>}
                  {dealerOptions.map(([c, n]) => <option key={c} value={c}>{n} ({c})</option>)}
                </select>
              </div>
            </div>
          )}
          <div className="col-span-2">
            <label className="block font-bold text-slate-700 mb-1">{t('제목')} *</label>
            <input required value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} className={input} placeholder={t('예: MTV1000 솔레노이드 밸브 불량 반복')} />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">{t('유형')}</label>
            <select value={form.category} onChange={e => setForm({ ...form, category: e.target.value })} className={input}>
              {COMPLAINT_CATEGORIES.map(c => <option key={c} value={c}>{t(c)}</option>)}
            </select>
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">{t('모델')}</label>
            <select value={form.model} onChange={e => setForm({ ...form, model: e.target.value })} className={input}>
              <option value="">{t('선택')}</option>
              {HANDLED_MODELS.map(m => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">{ef ? `${t('불량 장비 시리얼 번호')} *` : t('시리얼 번호 (선택)')}</label>
            <input required={ef} value={form.serial_number} onChange={e => setForm({ ...form, serial_number: e.target.value })} className={`${input} font-mono`} placeholder={ef ? t('1대만 입력') : t('여러 대면 쉼표로 구분')} />
            {ef && ship && ship.sn === sn && (
              <p className={`text-[11px] mt-1 font-bold ${shipDays !== null && shipDays >= 0 && shipDays <= EF_DAYS ? 'text-emerald-700' : 'text-amber-700'}`}>
                {!ship.found ? t('생산이력에 없는 시리얼입니다. 번호를 확인해 주세요.')
                  : shipDays === null ? t('출고일 정보가 없습니다. 출고일을 직접 확인해 주세요.')
                  : `${t('출고일')} ${ship.date} · ${shipDays}${t('일 경과')} · ${shipDays >= 0 && shipDays <= EF_DAYS ? t('90일 이내') : t('90일 이내 아님')}`}
              </p>
            )}
          </div>
          {ef && !isDealer && (
            <div>
              <label className="block font-bold text-slate-700 mb-1">{t('교체 장비 시리얼 번호')}</label>
              <input value={replacement} onChange={e => setReplacement(e.target.value)} className={`${input} font-mono`} placeholder={t('교체 출고 후 입력해도 됩니다')} />
            </div>
          )}
          <div>
            <label className="block font-bold text-slate-700 mb-1">{t('병원 (선택)')}</label>
            {isDealer
              ? <input value={form.hospital} onChange={e => setForm({ ...form, hospital: e.target.value })} className={input} />
              : <HospitalPicker value={{ id: null, name: form.hospital }} dealers={dealers} onChange={v => setForm(p => ({ ...p, hospital: v.name }))} className={input} />}
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">{t('작성자')}</label>
            <input value={form.writer_name} onChange={e => setForm({ ...form, writer_name: e.target.value })} className={input} />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">{t('연락처 (이메일/전화)')}</label>
            <input value={form.contact} onChange={e => setForm({ ...form, contact: e.target.value })} className={input} />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">{t('접수일')}</label>
            <input type="date" value={form.doc_date} onChange={e => setForm({ ...form, doc_date: e.target.value })} className={input} />
          </div>
        </div>
        <div>
          <label className="block font-bold text-slate-700 mb-1">{t('내용')} *</label>
          <textarea required rows={7} value={form.summary} onChange={e => setForm({ ...form, summary: e.target.value })} className={`${input} resize-y`}
            placeholder={t('발생 현상, 발생 빈도/대수, 사용 환경, 요청 사항 등을 적어 주세요.')} />
        </div>
        <div className="space-y-2">
          <label className="block font-bold text-slate-700">{t('첨부파일 (사진, 문서 등)')}</label>
          {files.length > 0 && (
            <ul className="space-y-1">
              {files.map(f => (
                <li key={f.path} className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs">
                  <span className="flex-1 truncate">📄 {f.name}</span><span className="text-slate-400">{fmtSize(f.size)}</span>
                  <button type="button" onClick={() => { setFiles(files.filter(x => x.path !== f.path)); setRemoved([...removed, f.path]) }} className="text-rose-600 font-bold">{t('삭제')}</button>
                </li>
              ))}
            </ul>
          )}
          <input type="file" multiple accept=".pdf,image/*,.doc,.docx,.xls,.xlsx,.hwp" onChange={e => setNewFiles(Array.from(e.target.files || []))}
            className="w-full text-xs border-2 border-dashed border-slate-200 rounded-xl p-2" />
          <p className="text-[11px] text-slate-400">{t('동영상처럼 큰 파일은 구글 드라이브 등 링크를 내용에 적어 주세요.')}</p>
        </div>
        <div className="flex justify-end gap-2 pt-2 border-t">
          <button type="button" onClick={onClose} className="px-5 py-2 bg-slate-100 rounded-lg font-bold">{t('취소')}</button>
          <button type="submit" disabled={saving} className="px-6 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-bold disabled:opacity-50">{saving ? t('저장 중...') : t('저장')}</button>
        </div>
      </form>
    </div>
  )
}

// ------------------------------------------------------------------
// 보기 (대리점: 내용 + 본사 처리 내용 / 본사: + 상태·처리 입력, MR 연결, 내부 의견)
// ------------------------------------------------------------------
export function ComplaintViewerModal({ doc, isDealer, dealers, myName, myUserId, isAdmin, isQaApprover, mrDocs, onClose, onEdit, onChanged, onOpenMr, onCreateMr, onOpenCase, onDeleted }: {
  doc: LinkedDoc; isDealer: boolean; dealers: Record<string, string>; myName: string
  myUserId?: string | null; isAdmin?: boolean; isQaApprover?: boolean; mrDocs: LinkedDoc[]
  onClose: () => void; onEdit: () => void; onChanged: (d?: LinkedDoc) => void
  onOpenMr?: (d: LinkedDoc) => void; onCreateMr?: (complaint: LinkedDoc) => void
  onOpenCase?: (caseId: string) => void; onDeleted?: () => void
}) {
  const { t } = useLang()
  const d: any = doc
  const f = doc.form || {}
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [resp, setResp] = useState({ status: doc.status || '접수', hq_response: d.hq_response || '', replacement: doc.replacement_serial || '' })
  const [saving, setSaving] = useState(false)
  const [mrIds, setMrIds] = useState<string[]>([])
  const [cases, setCases] = useState<any[]>([])
  const [mrQ, setMrQ] = useState('')

  const loadLinks = async () => {
    if (isDealer) return
    const { data } = await supabase.from('doc_relations').select('mr_id').eq('complaint_id', doc.id)
    setMrIds((data || []).map((r: any) => r.mr_id))
    const { data: links } = await supabase.from('service_case_links')
      .select('case_id, service_cases(id, case_number, serial_number, hospital_name, symptom, status)').eq('doc_id', doc.id)
    setCases((links || []).map((l: any) => l.service_cases).filter(Boolean))
  }
  useEffect(() => {
    (async () => {
      const paths = (doc.files || []).map(x => x.path)
      if (paths.length) {
        const { data } = await supabase.storage.from(BUCKET).createSignedUrls(paths, 3600)
        if (data) setUrls(Object.fromEntries(data.filter(x => x.signedUrl).map(x => [x.path as string, x.signedUrl as string])))
      }
      await loadLinks()
    })()
    setResp({ status: doc.status || '접수', hq_response: d.hq_response || '', replacement: doc.replacement_serial || '' })
  }, [doc])

  const approval = doc.qa_approval || 'pending'
  const saveResponse = async () => {
    const closing = ['조치완료', '종결'].includes(resp.status) && resp.status !== doc.status
    if (closing && approval === 'pending' && !confirm(t('아직 QA 승인 전입니다. 그래도 이 상태로 저장하시겠습니까?'))) return
    if (closing && isEf(doc) && approval === 'approved' && !resp.replacement.trim() && !confirm(t('교체 장비 시리얼 번호가 비어 있습니다. 그래도 이 상태로 저장하시겠습니까?'))) return
    setSaving(true)
    const patch: any = { status: resp.status, hq_response: resp.hq_response.trim() || null }
    if (isEf(doc)) patch.replacement_serial = resp.replacement.trim().toUpperCase() || null
    if ((resp.hq_response.trim() || '') !== (d.hq_response || '')) { patch.response_date = today(); patch.response_by = myName }
    const { data, error } = await supabase.from('linked_docs').update(patch).eq('id', doc.id).select().single()
    setSaving(false)
    if (error) return alert(`${t('저장 실패')}: ${error.message}`)
    onChanged(data as LinkedDoc)
  }

  // ✅ QA 승인 / 반려 / 승인 취소
  const decide = async (v: 'approved' | 'rejected' | 'pending') => {
    let comment: string | null = null
    if (v === 'pending') {
      if (!confirm(t('승인(반려)을 취소하고 승인 대기로 되돌리시겠습니까?'))) return
    } else {
      const ask = v === 'rejected' ? t('반려 사유를 입력해 주세요.') : isEf(doc) ? t('초도불량으로 인정하고 장비 교체를 승인합니다. 의견을 입력해 주세요. (선택)') : t('고객불만을 승인합니다. 의견을 입력해 주세요. (선택)')
      comment = prompt(ask)
      if (comment === null) return
      comment = comment.trim()
      if (v === 'rejected' && !comment) return alert(t('반려 사유를 입력해 주세요.'))
    }
    setSaving(true)
    const patch: any = { qa_approval: v, qa_approval_comment: comment || null }
    if (v === 'approved' && (doc.status || '접수') === '접수') patch.status = '검토중'
    const { data, error } = await supabase.from('linked_docs').update(patch).eq('id', doc.id).select().single()
    setSaving(false)
    if (error) return alert(`${t('저장 실패')}: ${error.message}`)
    onChanged(data as LinkedDoc)
  }

  const linkMr = async (mrId: string) => {
    const { error } = await supabase.from('doc_relations').insert([{ complaint_id: doc.id, mr_id: mrId }])
    if (error) return alert(`${t('연결 실패')}: ${error.message}`)
    if (resp.status === '접수' || resp.status === '검토중') {
      const { data } = await supabase.from('linked_docs').update({ status: 'MR 진행' }).eq('id', doc.id).select().single()
      if (data) onChanged(data as LinkedDoc)
    }
    loadLinks()
  }
  const unlinkMr = async (mrId: string) => {
    if (!confirm(t('이 MR 과의 연결을 해제하시겠습니까?'))) return
    await supabase.from('doc_relations').delete().eq('complaint_id', doc.id).eq('mr_id', mrId)
    loadLinks()
  }

  const linkedMrs = mrDocs.filter(m => mrIds.includes(m.id))
  const mrResults = useMemo(() => {
    const k = mrQ.trim().toLowerCase()
    if (!k) return []
    return mrDocs.filter(m => !mrIds.includes(m.id) && (m.doc_no.toLowerCase().includes(k) || m.title.toLowerCase().includes(k))).slice(0, 6)
  }, [mrDocs, mrIds, mrQ])

  const canEdit = isDealer ? (doc.status || '접수') === '접수' : true
  const canDelete = !!onDeleted && !isDealer && (isAdmin || (!!myUserId && d.created_by === myUserId && doc.qa_approval !== 'approved'))
  const remove = async () => {
    if (!confirm(`${doc.doc_no} · ${doc.title}\n\n${t('이 고객불만을 삭제하시겠습니까? 첨부 파일과 댓글도 함께 삭제됩니다.')}`)) return
    const { data, error } = await supabase.from('linked_docs').delete().eq('id', doc.id).select('id')
    if (error) return alert(`${t('삭제 실패')}: ${error.message}`)
    if (!data || data.length === 0) return alert(t('삭제 권한이 없습니다. 본인이 등록한 문서만 삭제할 수 있습니다.'))
    const paths = (doc.files || []).map(x => x.path)
    if (paths.length) await supabase.storage.from(BUCKET).remove(paths)
    onDeleted?.()
  }

  const row = (label: string, value: any) => (
    <div><p className="text-slate-500">{t(label)}</p><p className="font-bold break-words">{value || '-'}</p></div>
  )

  return (
    <div className="fixed inset-0 bg-slate-900/60 flex items-center justify-center p-4 z-[70]">
      <div className="bg-white rounded-2xl w-[min(960px,96vw)] max-h-[92vh] overflow-y-auto p-6 space-y-4 text-sm shadow-2xl">
        <div className="flex items-center gap-2 flex-wrap">
          <ComplaintStatusBadge status={doc.status} />{!isDealer && <ApprovalBadge value={approval} />}
          <h3 className="text-lg font-black text-slate-800"><span className="font-mono">{doc.doc_no}</span> · {doc.title}</h3>
          <div className="ml-auto flex gap-2">
            {canEdit && <button onClick={onEdit} className="border border-slate-200 hover:bg-slate-100 rounded-lg px-3 py-1 text-sm font-bold">{t('✏️ 수정')}</button>}
            {canDelete && <button onClick={remove} className="border border-rose-200 text-rose-600 hover:bg-rose-50 rounded-lg px-3 py-1 text-sm font-bold">{t('🗑 삭제')}</button>}
            <button onClick={onClose} className="text-slate-500 hover:text-slate-900 border border-slate-200 rounded-lg px-3 py-1 text-sm font-bold">{t('닫기')} ✕</button>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs">
          {row('대리점', dealers[d.dealer_code] || d.dealer_code)}
          {row('국가', f.country)}
          {row('유형', f.category ? t(f.category) : '')}
          {row('모델', f.model)}
          {row('시리얼 번호', f.serial_number && <span className="font-mono">{f.serial_number}</span>)}
          {isEf(doc) && row('교체 장비 S/N', doc.replacement_serial && <span className="font-mono">{doc.replacement_serial}</span>)}
          {row('병원', f.hospital)}
          {row('작성자', f.writer_name)}
          {row('접수일', doc.doc_date && <span className="font-mono">{doc.doc_date}</span>)}
        </div>

        <div>
          <p className="font-bold text-slate-700 mb-1">{t('내용')}</p>
          <div className="whitespace-pre-line border border-slate-200 rounded-xl p-3 min-h-[60px]">{doc.summary || '-'}</div>
        </div>

        {(doc.files || []).length > 0 && (
          <div>
            <p className="font-bold text-slate-700 mb-1">{t('첨부파일')}</p>
            <div className="flex flex-wrap gap-2">
              {doc.files.map(x => (
                <a key={x.path} href={urls[x.path] || undefined} target="_blank" rel="noreferrer" className="border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-bold hover:bg-blue-50">📄 {x.name}</a>
              ))}
            </div>
          </div>
        )}

        {/* QA 승인 (본사 전용) */}
        {!isDealer && (
          <div className={`border-2 rounded-xl p-4 space-y-2 ${approval === 'approved' ? 'border-emerald-200 bg-emerald-50/40' : approval === 'rejected' ? 'border-rose-200 bg-rose-50/40' : 'border-amber-200 bg-amber-50/40'}`}>
            <div className="flex items-center gap-2 flex-wrap">
              <p className="font-black text-slate-800">{isEf(doc) ? t('✅ QA 승인 (초도불량 · 장비 교체)') : t('✅ QA 승인')}</p>
              <ApprovalBadge value={approval} />
              {doc.qa_approval_at && <span className="text-[11px] text-slate-500">{doc.qa_approval_name || ''} · {new Date(doc.qa_approval_at).toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' }).slice(0, 16)}</span>}
              {isQaApprover && (
                <div className="ml-auto flex gap-2">
                  {approval === 'pending' ? (
                    <>
                      <button onClick={() => decide('approved')} disabled={saving} className="bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg px-4 py-1.5 text-sm font-bold disabled:opacity-50">{isEf(doc) ? t('장비 교체 승인') : t('승인')}</button>
                      <button onClick={() => decide('rejected')} disabled={saving} className="bg-white border border-rose-300 text-rose-600 hover:bg-rose-50 rounded-lg px-4 py-1.5 text-sm font-bold disabled:opacity-50">{t('반려')}</button>
                    </>
                  ) : (
                    <button onClick={() => decide('pending')} disabled={saving} className="bg-white border border-slate-300 text-slate-600 hover:bg-slate-50 rounded-lg px-3 py-1.5 text-xs font-bold disabled:opacity-50">{approval === 'approved' ? t('승인 취소') : t('반려 취소')}</button>
                  )}
                </div>
              )}
            </div>
            {doc.qa_approval_comment && <p className="whitespace-pre-line text-slate-700">{doc.qa_approval_comment}</p>}
            {approval === 'pending' && !isQaApprover && <p className="text-xs text-slate-500">{t('품질보증그룹의 승인을 기다리고 있습니다.')}</p>}
          </div>
        )}

        {/* 본사 처리 내용 (대리점 공개) */}
        <div className="border-2 border-blue-100 bg-blue-50/40 rounded-xl p-4 space-y-2">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="font-black text-blue-900">{t('🏢 본사 처리 내용')}</p>
            {d.response_date && <span className="text-[11px] text-slate-500">{d.response_date}{d.response_by ? ` · ${d.response_by}` : ''}</span>}
            {!isDealer && <span className="ml-auto text-[11px] text-blue-700 font-bold">{t('대리점 계정에 그대로 보입니다')}</span>}
          </div>
          {isDealer ? (
            <div className="whitespace-pre-line text-slate-800 min-h-[40px]">{d.hq_response || <span className="text-slate-400">{t('본사에서 검토 중입니다. 처리 내용이 등록되면 여기에 표시됩니다.')}</span>}</div>
          ) : (
            <>
              <div className="flex gap-2 items-center">
                <label className="text-xs font-bold text-slate-600">{t('상태')}</label>
                <select value={resp.status} onChange={e => setResp({ ...resp, status: e.target.value })} className="border rounded-lg px-2 py-1.5 text-sm font-bold bg-white">
                  {COMPLAINT_STATUSES.map(s => <option key={s} value={s}>{t(s)}</option>)}
                </select>
                {isEf(doc) && (
                  <>
                    <label className="text-xs font-bold text-slate-600 ml-3">{t('교체 장비 S/N')}</label>
                    <input value={resp.replacement} onChange={e => setResp({ ...resp, replacement: e.target.value })} className="border border-slate-300 rounded-lg px-2 py-1.5 text-sm font-mono bg-white uppercase w-48" />
                  </>
                )}
              </div>
              <textarea rows={4} value={resp.hq_response} onChange={e => setResp({ ...resp, hq_response: e.target.value })}
                className="w-full border border-slate-300 rounded-lg px-3 py-2 bg-white resize-y"
                placeholder={t('대리점에 안내할 처리 내용 (예: 개선 부품 적용 예정, 교체 방법 안내 등). 내부 검토 의견은 아래 댓글에 남겨 주세요.')} />
              <div className="flex justify-end">
                <button onClick={saveResponse} disabled={saving} className="bg-blue-600 hover:bg-blue-700 text-white rounded-lg px-4 py-1.5 text-sm font-bold disabled:opacity-50">{saving ? t('저장 중...') : t('처리 내용 저장')}</button>
              </div>
            </>
          )}
        </div>

        {!isDealer && (
          <>
            {/* MR 연결 */}
            <div className="border border-violet-200 rounded-xl p-4 space-y-2">
              <div className="flex items-center gap-2 flex-wrap">
                <p className="font-black text-violet-800">{t('📝 연결된 MR')}</p>
                <span className="text-[11px] text-slate-500">{t('품질회의에서 MR 로 결정된 경우 연결합니다.')}</span>
                {onCreateMr && <button onClick={() => onCreateMr(doc)} className="ml-auto bg-violet-600 hover:bg-violet-700 text-white rounded-lg px-3 py-1 text-xs font-bold">{t('+ 이 건으로 MR 작성')}</button>}
              </div>
              {linkedMrs.length === 0 ? <p className="text-xs text-slate-400">{t('연결된 MR 이 없습니다.')}</p> : (
                <ul className="space-y-1">
                  {linkedMrs.map(m => (
                    <li key={m.id} className="flex items-center gap-2 bg-violet-50/60 border border-violet-100 rounded-lg px-2.5 py-1.5">
                      <button onClick={() => onOpenMr?.(m)} className="font-mono font-bold text-violet-700 hover:underline">{isTempMrNo(m.doc_no) ? t('(번호 부여 예정)') : m.doc_no}</button>
                      <span className="truncate flex-1">{m.title}</span>
                      <span className="text-[11px] text-slate-500">{m.status ? t(m.status) : ''}</span>
                      <button onClick={() => unlinkMr(m.id)} className="text-slate-400 hover:text-rose-600 text-xs font-bold px-1" title={t('연결 해제')}>✕</button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="flex gap-2">
                <input value={mrQ} onChange={e => setMrQ(e.target.value)} placeholder={t('기존 MR 검색해서 연결 (번호 또는 제목)')} className="flex-1 border rounded-lg px-3 py-1.5 text-xs" />
              </div>
              {mrResults.length > 0 && (
                <ul className="border border-slate-100 rounded-lg divide-y divide-slate-100">
                  {mrResults.map(m => (
                    <li key={m.id} className="flex items-center gap-2 px-2.5 py-1.5 hover:bg-violet-50 text-xs">
                      <span className="font-mono font-bold">{isTempMrNo(m.doc_no) ? t('(번호 부여 예정)') : m.doc_no}</span>
                      <span className="truncate flex-1">{m.title}</span>
                      <button onClick={() => { linkMr(m.id); setMrQ('') }} className="bg-violet-600 hover:bg-violet-700 text-white rounded px-2 py-0.5 text-[11px] font-bold">{t('연결')}</button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* 연계된 서비스 이력 */}
            {cases.length > 0 && (
              <div>
                <p className="font-bold text-slate-700 mb-1">{t('연계된 서비스 이력')}</p>
                <table className="w-full text-xs border border-slate-200">
                  <thead className="bg-slate-100"><tr><th className="p-2 text-left">{t('접수번호')}</th><th className="p-2 text-left">{t('시리얼 번호')}</th><th className="p-2 text-left">{t('병원')}</th><th className="p-2 text-left">{t('증상')}</th></tr></thead>
                  <tbody>
                    {cases.map(c => (
                      <tr key={c.id} className="border-t border-slate-100">
                        <td className="p-2 font-mono font-bold">{onOpenCase ? <button onClick={() => onOpenCase(c.id)} className="text-rose-600 hover:underline">{c.case_number}</button> : c.case_number}</td>
                        <td className="p-2 font-mono">{c.serial_number}</td><td className="p-2">{c.hospital_name || '-'}</td><td className="p-2 truncate max-w-[260px]">{c.symptom || '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div>
              <p className="font-bold text-slate-700 mb-1">{t('🔒 내부 검토 의견 (본사 전용 · 대리점에 보이지 않음)')}</p>
              <CommentThread targetType="doc" targetId={doc.id} myUserId={myUserId} isAdmin={isAdmin} onChanged={() => onChanged()} />
            </div>
          </>
        )}
      </div>
    </div>
  )
}

// ------------------------------------------------------------------
// 목록
// ------------------------------------------------------------------
export function ComplaintsTab({ docs, isDealer, dealers, mrCounts = {}, commentCounts = {}, onCreate, onOpen }: {
  docs: LinkedDoc[]; isDealer: boolean; dealers: Record<string, string>
  mrCounts?: Record<string, number>; commentCounts?: Record<string, number>
  onCreate: () => void; onOpen: (d: LinkedDoc) => void
}) {
  const { t } = useLang()
  const [status, setStatus] = useState('all')
  const [dealer, setDealer] = useState('all')
  const [q, setQ] = useState('')
  const thisYear = today().slice(0, 4)
  const [year, setYear] = useState(thisYear)
  const [cat, setCat] = useState('all')
  const [appr, setAppr] = useState('all')
  const years = Array.from(new Set([thisYear, ...docs.map(d => (d.doc_date || '').slice(0, 4)).filter(Boolean)])).sort().reverse()
  const inYear = docs.filter(d => year === 'all' || (d.doc_date || '').slice(0, 4) === year)
  const efs = inYear.filter(isEf)
  const byModel = Object.entries(efs.reduce((m: Record<string, number>, d) => { const k = d.form?.model || '-'; m[k] = (m[k] || 0) + 1; return m }, {})).sort((a, b) => b[1] - a[1])
  const dealerList = Array.from(new Set(docs.map((d: any) => d.dealer_code).filter(Boolean))) as string[]
  const list = inYear.filter((d: any) =>
    (cat === 'all' || d.form?.category === cat) &&
    (appr === 'all' || (d.qa_approval || 'pending') === appr) &&
    (status === 'all' || (status === 'open' ? !['조치완료', '종결'].includes(d.status || '접수') : (d.status || '접수') === status)) &&
    (dealer === 'all' || d.dealer_code === dealer) &&
    (!q.trim() || [d.doc_no, d.title, d.summary || '', d.form?.model || '', d.form?.serial_number || '', d.replacement_serial || '', dealers[d.dealer_code] || '']
      .some((x: string) => x.toLowerCase().includes(q.trim().toLowerCase()))))
  const count = (s: string) => inYear.filter(d => (d.status || '접수') === s).length

  const waiting = inYear.filter(d => (d.qa_approval || 'pending') === 'pending').length
  const efApproved = efs.filter(d => d.qa_approval === 'approved')
  const efReplaced = efApproved.filter(d => d.replacement_serial).length
  const openCount = inYear.filter(d => !['조치완료', '종결'].includes(d.status || '접수')).length
  const yearLabel = year === 'all' ? t('전체 기간') : year
  const filtered = status !== 'all' || cat !== 'all' || appr !== 'all' || dealer !== 'all' || !!q.trim()
  const reset = () => { setStatus('all'); setCat('all'); setAppr('all'); setDealer('all'); setQ('') }
  const kpi = (dot: string, label: string, value: React.ReactNode, sub: string, on: boolean, onClick: () => void) => (
    <button onClick={onClick} className={`text-left bg-white p-5 rounded-2xl border shadow-sm hover:border-blue-300 hover:shadow transition min-w-0 ${on ? 'border-blue-500 ring-1 ring-blue-500' : 'border-slate-200'}`}>
      <p className="text-xs font-bold text-slate-500 flex items-center gap-2"><span className={`w-2 h-2 rounded-full ${dot}`}></span>{label}</p>
      <p className="text-3xl font-black text-slate-800 mt-2">{value}<span className="text-sm font-bold text-slate-400 ml-1">{t('건')}</span></p>
      <p className="text-xs text-slate-500 mt-1 truncate">{sub}</p>
    </button>
  )
  const sel = 'border border-slate-200 rounded-lg px-2.5 py-2 text-sm text-slate-700 bg-white focus:border-blue-500 outline-none'

  return (
    <div className="space-y-6">
      {!isDealer && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {kpi('bg-blue-600', `${t('고객불만 접수')} (${yearLabel})`, inYear.length, `${t('진행 중')} ${openCount}${t('건')}`, false, reset)}
          {kpi('bg-amber-500', t('QA 승인 대기'), waiting, t('누르면 대기 건만 표시'), appr === 'pending', () => setAppr(appr === 'pending' ? 'all' : 'pending'))}
          {kpi('bg-rose-500', `${t('초도불량')} (${yearLabel})`, efs.length, byModel.length ? byModel.map(([m, n]) => `${m} ${n}`).join(' · ') : t('접수된 건 없음'), cat === EARLY_FAILURE, () => setCat(cat === EARLY_FAILURE ? 'all' : EARLY_FAILURE))}
          {kpi('bg-emerald-500', t('초도불량 장비 교체 완료'), efReplaced, `${t('교체 승인')} ${efApproved.length}${t('건 중')}`, cat === EARLY_FAILURE && appr === 'approved', () => { const on = cat === EARLY_FAILURE && appr === 'approved'; setCat(on ? 'all' : EARLY_FAILURE); setAppr(on ? 'all' : 'approved') })}
        </div>
      )}

      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
        {/* 상태 탭 + 접수 버튼 */}
        <div className="flex items-center gap-4 px-5 border-b border-slate-200">
          <div className="flex gap-1 overflow-x-auto">
            {['all', ...COMPLAINT_STATUSES].map(s => {
              const n = s === 'all' ? inYear.length : count(s)
              return (
                <button key={s} onClick={() => setStatus(s)} className={`px-3 py-4 text-sm font-bold whitespace-nowrap border-b-2 transition ${status === s ? 'border-blue-600 text-blue-700' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>
                  {s === 'all' ? t('전체') : t(s)} <span className={n ? '' : 'text-slate-300'}>{n}</span>
                </button>
              )
            })}
          </div>
          <button onClick={onCreate} className="ml-auto shrink-0 bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold px-4 py-2 rounded-lg transition">{t('+ 고객불만 접수')}</button>
        </div>

        {/* 조회 조건 */}
        <div className="flex items-center gap-2 flex-wrap px-5 py-3 bg-slate-50/60 border-b border-slate-100">
          <input value={q} onChange={e => setQ(e.target.value)} placeholder={t('번호, 제목, 모델, 시리얼 검색')} className={`${sel} w-72 placeholder:text-slate-400`} />
          <select value={year} onChange={e => setYear(e.target.value)} className={sel}>
            {years.map(y => <option key={y} value={y}>{y}</option>)}
            <option value="all">{t('연도: 전체')}</option>
          </select>
          <select value={cat} onChange={e => setCat(e.target.value)} className={sel}>
            <option value="all">{t('유형: 전체')}</option>
            {COMPLAINT_CATEGORIES.map(c => <option key={c} value={c}>{t(c)}</option>)}
          </select>
          {!isDealer && (
            <select value={dealer} onChange={e => setDealer(e.target.value)} className={`${sel} max-w-[220px]`}>
              <option value="all">{t('대리점: 전체')}</option>
              {dealerList.map(c => <option key={c} value={c}>{dealers[c] || c}</option>)}
            </select>
          )}
          {filtered && <button onClick={reset} className="text-xs font-bold text-slate-500 hover:text-blue-700 px-2">{t('조건 초기화')}</button>}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-slate-500">
              <tr className="border-b border-slate-100 whitespace-nowrap">
                <th className="px-5 py-3 font-bold">{t('번호')}</th>
                <th className="px-3 py-3 font-bold">{t('내용')}</th>
                <th className="px-3 py-3 font-bold">{t('제품')}</th>
                {!isDealer && <th className="px-3 py-3 font-bold">{t('대리점')}</th>}
                <th className="px-3 py-3 font-bold">{t('상태')}</th>
                {!isDealer && <th className="px-3 py-3 font-bold">{t('QA 승인')}</th>}
                <th className="px-5 py-3 font-bold">{t('본사 처리')}</th>
              </tr>
            </thead>
            <tbody>
              {list.length === 0 && <tr><td colSpan={isDealer ? 5 : 7} className="p-10 text-center text-slate-400">{filtered ? t('조건에 맞는 고객불만이 없습니다.') : t('등록된 고객불만이 없습니다.')}</td></tr>}
              {list.map((d: any) => (
                <tr key={d.id} onClick={() => onOpen(d)} className="border-b border-slate-100 last:border-0 hover:bg-blue-50/50 cursor-pointer align-top">
                  <td className="px-5 py-3.5 whitespace-nowrap">
                    <p className="font-mono font-bold text-blue-700">{d.doc_no}</p>
                    <p className="text-xs text-slate-400 mt-0.5 font-mono">{d.doc_date || ''}</p>
                  </td>
                  <td className="px-3 py-3.5 min-w-[240px]">
                    <p className="font-bold text-slate-800 line-clamp-1">{d.title}</p>
                    <p className="text-xs mt-0.5 flex items-center gap-2 text-slate-500">
                      <span className={isEf(d) ? 'text-rose-600 font-bold' : ''}>{d.form?.category ? t(d.form.category) : ''}</span>
                      {!isDealer && mrCounts[d.id] ? <span className="text-violet-700 font-bold">MR {mrCounts[d.id]}</span> : null}
                      {!isDealer && commentCounts[d.id] ? <span>💬 {commentCounts[d.id]}</span> : null}
                    </p>
                  </td>
                  <td className="px-3 py-3.5 whitespace-nowrap">
                    <p className="text-slate-800">{d.form?.model || '-'}</p>
                    {d.form?.serial_number && <p className="text-xs text-slate-500 font-mono mt-0.5 max-w-[240px] truncate" title={d.form.serial_number}>{d.form.serial_number}</p>}
                    {d.replacement_serial && <p className="text-xs text-emerald-700 font-mono font-bold mt-0.5">→ {d.replacement_serial}</p>}
                  </td>
                  {!isDealer && <td className="px-3 py-3.5 max-w-[220px]"><p className="truncate text-slate-700">{dealers[d.dealer_code] || d.dealer_code || '-'}</p></td>}
                  <td className="px-3 py-3.5"><ComplaintStatusBadge status={d.status} /></td>
                  {!isDealer && <td className="px-3 py-3.5"><ApprovalBadge value={d.qa_approval} /></td>}
                  <td className="px-5 py-3.5 whitespace-nowrap text-xs">{d.hq_response ? <span className="text-emerald-700 font-bold">{t('답변 있음')}</span> : <span className="text-slate-400">{t('답변 전')}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// ------------------------------------------------------------------
// MR 화면에서: 이 MR 과 연결된 고객불만
// ------------------------------------------------------------------
export function RelatedComplaints({ mrId, complaints, dealers, onOpen }: {
  mrId: string; complaints: LinkedDoc[]; dealers: Record<string, string>; onOpen?: (d: LinkedDoc) => void
}) {
  const { t } = useLang()
  const [ids, setIds] = useState<string[]>([])
  useEffect(() => {
    supabase.from('doc_relations').select('complaint_id').eq('mr_id', mrId).then(({ data }) => setIds((data || []).map((r: any) => r.complaint_id)))
  }, [mrId])
  const list = complaints.filter(c => ids.includes(c.id))
  return (
    <div>
      <p className="font-bold text-slate-700 mb-1">{t('📣 관련 고객불만')}</p>
      {list.length === 0 ? <p className="text-xs text-slate-400">{t('연결된 고객불만이 없습니다. (고객불만 화면에서 MR 을 연결할 수 있습니다)')}</p> : (
        <ul className="space-y-1">
          {list.map((c: any) => (
            <li key={c.id} className="flex items-center gap-2 bg-rose-50/50 border border-rose-100 rounded-lg px-2.5 py-1.5 text-xs">
              <ComplaintStatusBadge status={c.status} />
              <button onClick={() => onOpen?.(c)} className="font-mono font-bold text-rose-700 hover:underline">{c.doc_no}</button>
              <span className="truncate flex-1">{c.title}</span>
              <span className="text-slate-500">{dealers[c.dealer_code] || c.dealer_code || ''}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
