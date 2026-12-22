'use client'

// 📝 MR (Modification Request) 웹 양식 — MSF-730-026 (Rev.06)
//  - 종이 양식과 같은 배치 (4페이지), A4 인쇄 / PDF 저장
//  - ✏️ 수정 모드에서 각 칸 직접 입력, 체크박스 클릭
//  - 서명: 작성 / 검토 / 승인 / 개발 팀장 / 개발 본부장 — 로그인한 본인 서명만 (DB 함수 mr_sign)

import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../lib/supabase'
import { useLang } from '../lib/i18n'
import type { LinkedDoc } from './LinkedDocs'
import { CommentThread } from './Comments'
import { notifyDoc } from '../lib/notify'

export const MR_FORM_NO = 'MSF-730-026(Rev.06)'
const REQ_TYPES = ['Field Complaint', 'PMS', '품질문제', '생산성향상', '원가절감', '신뢰성향상', '기능추가/삭제', '기타']
const PRIORITIES = ['즉시검토', '검토요망', '차후 검토', '설계개발 반영', 'MR 진행 중']
export const MR_STATUSES = ['접수', '품질회의 승인', '작성중', '결재완료', '개발검토중', '반영완료', '기각']

// 3. 설계변경 검토 사항
const CHECKLIST: [string, string[]][] = [
  ['연구소', ['추가 검증 시험', '검사/검증 계측기 추가', '인정시험 기준 마련/변경', '인정시험 기준서 개정', '조정 방법 마련/변경', '생산(작업) 방법 마련/변경', '수입검사 기준 마련/변경', '제품검사 기준 마련/변경', '호환성 가능성/범위']],
  ['RA', ['국가별 인증 변경 가능 여부', '규격시험', '기술문서 심사', '품목변경 허가']],
  ['QA', ['Specification 개정', '제품표준서 개정']],
  ['QC', ['인정시험', '제품 검사 기준서 개정', '제품 검사 성적서 개정']],
  ['QC ', ['수입 검사 기준서 개정', '수입 검사 성적서 개정', '설계 변경 관련 교육']],
  ['품질본부', ['변경점 통보서', '판매 제품 적용 여부', '판매 제품 적용 범위', '최종 양산 적용시점', '최종 판매 적용시점']],
  ['구매', ['부품 공급자 변경/추가', '부품 공급 여/부', '재고 처리 방법', '안전 재고 마련 방법']],
  ['국내영업', ['국내 대리점 통보']],
  ['마케팅', ['Catalog(제품/Spec)']],
  ['생산', ['작업 표준서 개정', '조정사양서 개정', '생산/포장/출하 가능 시점']],
  ['해외영업', ['안전 재고량(기존 계약 제품)', '재고 처리 방법', '해외 대리점 통보', '해외국가 허가 변경', 'SKD/OEM']],
  ['고객서비스', ['안전 재고량(서비스)', '서비스 대응 방안', '설계 변경관련 대리점 교육', '필드 서비스']],
]
// 4. 설계 변경 검토 회의
const MEETING: [string, string[]][] = [
  ['연구소', ['설계 변경 가능 여부', '설계 변경 검토 사항 중 문제', '설계 변경 시 예상되는 문제', '기타']],
  ['RA', ['설계 변경 가능 여부', '설계 변경 검토 사항 중 문제', '기타']],
  ['품질 보증 그룹', ['설계 변경 가능 여부', '설계 변경 검토 사항 중 문제', '기타']],
  ['품질 관리 그룹', ['설계 변경 가능 여부', '설계 변경 검토 사항 중 문제', '기타']],
  ['생산 그룹', ['설계 변경 가능 여부', '설계 변경 검토 사항 중 문제', '기타']],
  ['SCM 그룹', ['설계 변경 가능 여부', '설계 변경 검토 사항 중 문제', '기타']],
  ['영업 그룹', ['설계 변경 가능 여부', '설계 변경 검토 사항 중 문제', '기타']],
]
type SignSlot = 'prepared' | 'reviewed' | 'approved' | 'dev_lead' | 'dev_head'
const SLOT_LABEL: Record<SignSlot, string> = { prepared: '작성', reviewed: '검토', approved: '승인', dev_lead: '개발 팀장', dev_head: '개발 본부장' }
const PART1_KEYS = ['writer_name', 'writer_dept', 'write_date', 'title', 'model', 'part_name', 'req_types', 'priority', 'content', 'request', 'attachments_note']

// 품질보증이 번호를 부여하기 전 임시 번호
export const isTempMrNo = (no?: string) => !no || no.includes('임시')

const dot = (d?: string) => (d ? d.replace(/-/g, '.') : '')
const sd = (iso?: string) => (iso ? new Date(iso).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' }).replace(/\.\s*$/, '').replace(/\.\s/g, '/') : '')

export function MrFormModal({ doc, me, onClose, onSaved, canAssignNo, nextNo, userNames = [], myUserId, isAdmin, canApprove, onCommentsChanged }: {
  doc: LinkedDoc & { form?: any }
  me: { name: string; department?: string | null }
  onClose: () => void
  onSaved: (d: LinkedDoc) => void
  canAssignNo?: boolean          // 품질보증그룹: MR 번호 부여/수정
  nextNo?: string                // 다음 번호 제안 (MR-연도-순번)
  userNames?: string[]           // 접수 담당자 입력 도우미
  canApprove?: boolean           // '승인' 칸 서명: 최종 승인 권한자(그룹장/팀장)와 관리자만
  myUserId?: string | null; isAdmin?: boolean; onCommentsChanged?: () => void
}) {
  const { t } = useLang()
  const initForm = () => {
    const f = { ...(doc.form || {}) }
    if (!f.writer_name) f.writer_name = me.name
    if (!f.writer_dept) f.writer_dept = me.department || ''
    if (!f.write_date) f.write_date = doc.doc_date || new Date().toISOString().slice(0, 10)
    if (!f.title) f.title = doc.title || ''
    if (!f.content && doc.summary) f.content = doc.summary
    return f
  }
  const [form, setForm] = useState<any>(initForm)
  const [orig, setOrig] = useState<any>(initForm)
  const [head, setHead] = useState({ doc_no: doc.doc_no, status: doc.status || '작성중' })
  const [headOrig, setHeadOrig] = useState({ doc_no: doc.doc_no, status: doc.status || '작성중' })
  const [edit, setEdit] = useState(!doc.form || Object.keys(doc.form).length === 0)
  const [busy, setBusy] = useState(false)
  const [sigImgs, setSigImgs] = useState<Record<string, string | null>>({})

  const signs: Record<string, any> = form.signs || {}
  const locked = !!signs.approved   // 승인 후 1번 작성란 잠금
  const dirty = JSON.stringify(form) !== JSON.stringify(orig) || JSON.stringify(head) !== JSON.stringify(headOrig)

  // 서명 이미지
  useEffect(() => {
    const ids = Object.values(signs).map((s: any) => s?.uid).filter(Boolean)
    if (!ids.length) return
    supabase.rpc('signature_cards', { ids }).then(({ data }) => {
      if (data) setSigImgs(Object.fromEntries((data as any[]).map(d => [d.user_id, d.signature])))
    })
  }, [JSON.stringify(signs)])

  // 인쇄: 이 양식만 출력
  useEffect(() => {
    document.body.classList.add('print-mr')
    return () => document.body.classList.remove('print-mr')
  }, [])
  // 저장 안 된 변경 → 창 닫기 경고
  useEffect(() => {
    if (!dirty) return
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', h)
    return () => window.removeEventListener('beforeunload', h)
  }, [dirty])

  const set = (k: string, v: any) => setForm((f: any) => ({ ...f, [k]: v }))
  const setNested = (k: string, sub: string, v: any) => setForm((f: any) => ({ ...f, [k]: { ...(f[k] || {}), [sub]: v } }))
  const canEdit = (key?: string) => edit && !(locked && key && PART1_KEYS.includes(key))

  const close = () => {
    if (dirty && !confirm(`${t('저장되지 않은 변경 내용이 있습니다.')}\n${t('저장하지 않고 나가시겠습니까?')}`)) return
    onClose()
  }

  const save = async () => {
    if (!dirty) return alert(t('변경된 내용이 없습니다.'))
    if (!String(form.title || '').trim()) return alert(t('TITLE을 입력해 주세요.'))
    if (canAssignNo && !head.doc_no.trim()) return alert(t('MR 번호를 입력해 주세요.'))
    if (!confirm(t('변경된 내용을 저장하시겠습니까?'))) return
    setBusy(true)
    const { signs: _s, ...body } = form
    const { data, error } = await supabase.from('linked_docs').update({
      form: body, status: head.status, ...(canAssignNo ? { doc_no: head.doc_no.trim() } : {}),
      title: String(form.title).trim(), summary: form.content || null, doc_date: form.write_date || null,
    }).eq('id', doc.id).select().single()
    setBusy(false)
    if (error) return alert(`${t('저장 실패')}: ${/duplicate|unique/i.test(error.message) ? t('이미 등록된 번호입니다.') : error.message}`)
    const nf = { ...(data as any).form }
    setForm(nf); setOrig(nf)
    const nh = { doc_no: (data as any).doc_no, status: (data as any).status || '' }
    setHead(nh); setHeadOrig(nh)
    setEdit(false)
    notifyDoc(doc.id)
    onSaved(data as LinkedDoc)
  }

  // 🔢 MR 번호 부여 (품질보증) — 접수자/접수일이 비어 있으면 함께 기록
  const assignNo = async () => {
    if (dirty) return alert(t('저장되지 않은 변경 내용이 있습니다. 먼저 저장해 주세요.'))
    const no = (prompt(t('부여할 MR 번호를 입력하세요'), isTempMrNo(head.doc_no) ? (nextNo || '') : head.doc_no) || '').trim()
    if (!no || no === head.doc_no) return
    const { signs: _s, ...body } = form
    const today = new Date().toISOString().slice(0, 10)
    const nb = { ...body, receiver_name: body.receiver_name || me.name, receiver_dept: body.receiver_dept || me.department || '', receive_date: body.receive_date || today }
    setBusy(true)
    const { data, error } = await supabase.from('linked_docs').update({ doc_no: no, form: nb }).eq('id', doc.id).select().single()
    setBusy(false)
    if (error) return alert(`${t('저장 실패')}: ${/duplicate|unique/i.test(error.message) ? t('이미 등록된 번호입니다.') : error.message}`)
    const nf = { ...(data as any).form }
    setForm(nf); setOrig(nf)
    const nh = { ...head, doc_no: (data as any).doc_no }
    setHead(nh); setHeadOrig(nh)
    alert(`${t('MR 번호가 부여되었습니다')}: ${no}`)
    onSaved(data as LinkedDoc)
  }

  const sign = async (slot: SignSlot, on: boolean) => {
    if (dirty) return alert(t('저장되지 않은 변경 내용이 있습니다. 먼저 저장한 뒤 서명해 주세요.'))
    const label = t(SLOT_LABEL[slot])
    if (!confirm(on ? `'${label}' ${t('칸에 서명하시겠습니까?')}` : `'${label}' ${t('서명을 취소하시겠습니까?')}`)) return
    setBusy(true)
    const { data, error } = await supabase.rpc('mr_sign', { p_doc: doc.id, p_slot: slot, p_on: on })
    setBusy(false)
    if (error) return alert(`${t('서명 실패')}: ${error.message}`)
    const nf = { ...(data as any) }
    setForm(nf); setOrig(nf)
    onSaved({ ...doc, form: nf } as any)
  }

  // ---------- 화면 조각 ----------
  const inp = 'w-full border border-blue-300 bg-blue-50/60 rounded px-1 py-0.5 text-[11px] focus:outline-none focus:ring-2 focus:ring-blue-300'
  const txt = (key: string, cls = '') => canEdit(key)
    ? <input value={form[key] || ''} onChange={e => set(key, e.target.value)} className={`${inp} ${cls}`} />
    : <span className={cls}>{form[key] || ''}</span>
  const area = (key: string, rows = 4) => canEdit(key)
    ? <textarea rows={rows} value={form[key] || ''} onChange={e => set(key, e.target.value)} className={`${inp} resize-y`} />
    : <div className="whitespace-pre-line">{form[key] || ''}</div>
  const date = (key: string) => canEdit(key)
    ? <input type="date" value={form[key] || ''} onChange={e => set(key, e.target.value)} className={inp} />
    : <span>{dot(form[key])}</span>
  const box = (on: boolean, onClick?: () => void, label?: string, key?: string) => (
    <span key={label || String(on)} onClick={canEdit(key) && onClick ? onClick : undefined}
      className={`inline-flex items-center gap-0.5 mr-2 whitespace-nowrap ${canEdit(key) && onClick ? 'cursor-pointer hover:text-blue-700' : ''}`}>
      <span className="text-[12px] leading-none">{on ? '■' : '□'}</span>{label && <span>{label}</span>}
    </span>
  )
  const signCell = (slot: SignSlot, h = 'h-12') => {
    const s = signs[slot]
    return (
      <div className={`${h} flex flex-col items-center justify-center relative group`}>
        {s ? (
          <>
            {sigImgs[s.uid] ? <img src={sigImgs[s.uid] as string} alt="sign" className="max-h-9 max-w-[90px] object-contain" /> : <span className="font-bold text-[12px]">{s.name}</span>}
            <button onClick={() => sign(slot, false)} disabled={busy} className="absolute top-0 right-0 hidden group-hover:block text-[9px] text-rose-600 bg-white/90 border border-rose-200 rounded px-1 print:hidden">{t('취소')}</button>
          </>
        ) : slot === 'approved' && !canApprove ? (
          <span className="text-[10px] text-slate-300 print:hidden">{t('승인 대기')}</span>
        ) : (
          <button onClick={() => sign(slot, true)} disabled={busy} className="text-[10px] text-blue-600 border border-dashed border-blue-300 rounded px-1.5 py-0.5 hover:bg-blue-50 print:hidden">{t('✍️ 서명')}</button>
        )}
      </div>
    )
  }
  // ⚠️ 컴포넌트가 아니라 함수로 호출 (입력 중 포커스가 풀리지 않도록)
  const page = (n: number, children: React.ReactNode, sub = true) => (
    <div className="mr-page bg-white text-slate-900 mx-auto shadow-md print:shadow-none border border-slate-200 print:border-none w-[210mm] min-h-[297mm] px-[12mm] py-[10mm] flex flex-col text-[11px]">
      {n > 1 && (
        <div className="flex items-end gap-6 border-b-2 border-slate-900 pb-1 mb-1">
          <div>
            <img src="/MEKICS-Service-Portal/report-logo.png" onError={e => { const i = e.currentTarget; if (!i.src.endsWith('/logo.png')) i.src = '/MEKICS-Service-Portal/logo.png' }} alt="MEK" className="h-8 object-contain" />
            {sub && <p className="text-[8px] font-bold text-slate-600">Intensive Care System</p>}
          </div>
          <h1 className="text-[22px] font-bold tracking-tight">Modification Request</h1>
        </div>
      )}
      <div className="flex-1">{children}</div>
      <div className="flex justify-between text-[9px] text-slate-600 pt-2 mt-2">
        <span>{MR_FORM_NO}</span><span>{n}/4</span><span>MEKICS Co., Ltd.</span>
      </div>
    </div>
  )
  const th = 'bg-slate-100 font-bold text-center border border-slate-800 px-1 py-1'
  const td = 'border border-slate-800 px-1.5 py-1 align-middle'
  const tdc = 'border border-slate-800 px-1.5 py-0 align-middle h-[4.55mm]'   // 검토사항 표: 51줄이 한 장에 들어가도록

  const checklistRows = useMemo(() => CHECKLIST.flatMap(([dept, items]) => items.map((it, i) => ({ dept, it, first: i === 0, span: items.length }))), [])

  return createPortal(
    <div id="mr-root" className="fixed inset-0 z-[80] bg-slate-900/70 overflow-y-auto print:static print:bg-white print:overflow-visible">
      {/* 상단 도구 막대 */}
      <div className={`sticky top-0 z-10 px-4 py-2.5 flex flex-wrap items-center gap-2 shadow print:hidden ${edit ? 'bg-blue-600 text-white' : 'bg-white text-slate-800'}`}>
        <span className="font-black">📝 MR</span>
        {edit && canAssignNo
          ? <input value={head.doc_no} onChange={e => setHead({ ...head, doc_no: e.target.value })} className="text-slate-900 rounded px-2 py-1 text-sm font-mono w-44" title={t('MR 번호 (품질보증 부여)')} />
          : <span className="font-mono font-bold">{isTempMrNo(head.doc_no) ? t('MR 번호: 품질보증 부여 예정') : head.doc_no}</span>}
        {canAssignNo && !edit && (
          <button onClick={assignNo} disabled={busy} className="bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1 rounded-lg text-xs font-bold">{isTempMrNo(head.doc_no) ? t('🔢 MR 번호 부여') : t('🔢 번호 수정')}</button>
        )}
        <select value={head.status} disabled={!edit} onChange={e => setHead({ ...head, status: e.target.value })} className="text-slate-900 rounded px-2 py-1 text-xs font-bold border border-slate-300">
          {MR_STATUSES.map(s => <option key={s} value={s}>{t(s)}</option>)}
        </select>
        {edit && (dirty ? <span className="bg-amber-400 text-slate-900 text-[11px] font-black px-2 py-0.5 rounded">● {t('저장 안 됨')}</span> : <span className="text-[11px] opacity-80">{t('변경 없음')}</span>)}
        {locked && <span className="text-[11px] bg-emerald-100 text-emerald-800 border border-emerald-300 rounded px-2 py-0.5 font-bold">{t('승인 완료 — 1. 의뢰부서 작성란 잠김')}</span>}
        <div className="ml-auto flex gap-2">
          {edit ? (
            <>
              <button onClick={() => { if (!dirty || confirm(t('변경한 내용을 취소하시겠습니까?'))) { setForm(orig); setHead(headOrig); setEdit(false) } }} className="bg-white/15 hover:bg-white/25 px-3 py-1.5 rounded-lg text-xs font-bold">{t('취소')}</button>
              <button onClick={save} disabled={busy} className="bg-white text-blue-700 hover:bg-blue-50 px-4 py-1.5 rounded-lg text-xs font-black">{t('💾 저장')}</button>
            </>
          ) : (
            <button onClick={() => setEdit(true)} className="bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 rounded-lg text-xs font-bold">{t('✏️ 수정')}</button>
          )}
          <button onClick={() => { if (dirty) return alert(t('저장되지 않은 변경 내용이 있습니다. 먼저 저장해 주세요.')); window.print() }} className="bg-slate-900 hover:bg-slate-800 text-white px-3 py-1.5 rounded-lg text-xs font-bold">{t('🖨️ 인쇄 / PDF')}</button>
          <button onClick={close} className={`border rounded-lg px-3 py-1.5 text-xs font-bold ${edit ? 'border-white/40' : 'border-slate-300'}`}>{t('닫기')} ✕</button>
        </div>
      </div>

      <div className="py-6 space-y-6 print:py-0 print:space-y-0">
        {/* ───────── 1페이지 ───────── */}
        {page(1, <>
          <div className="flex items-start justify-between">
            <div className="pt-3">
              <img src="/MEKICS-Service-Portal/report-logo.png" onError={e => { const i = e.currentTarget; if (!i.src.endsWith('/logo.png')) i.src = '/MEKICS-Service-Portal/logo.png' }} alt="MEK" className="h-9 object-contain" />
            </div>
            <h1 className="text-[22px] font-bold tracking-tight pt-4">Modification Request</h1>
            <table className="border-collapse text-center text-[10px]">
              <thead><tr>{(['prepared', 'reviewed', 'approved'] as SignSlot[]).map(s => <th key={s} className="border border-slate-800 px-3 py-0.5 font-normal w-[22mm]">{t(SLOT_LABEL[s])}</th>)}</tr></thead>
              <tbody>
                <tr>{(['prepared', 'reviewed', 'approved'] as SignSlot[]).map(s => <td key={s} className="border border-slate-800">{signCell(s)}</td>)}</tr>
                <tr>{(['prepared', 'reviewed', 'approved'] as SignSlot[]).map(s => <td key={s} className="border border-slate-800 h-5 font-mono">{sd(signs[s]?.at)}</td>)}</tr>
              </tbody>
            </table>
          </div>
          <p className="mt-1 font-bold border-b border-slate-800 inline-block pr-16">MR No : {isTempMrNo(head.doc_no) ? 'MR-' : head.doc_no}</p>

          <p className="mt-2 font-bold">1. {t('의뢰부서 작성 란')}</p>
          <table className="w-full border-collapse">
            <tbody>
              <tr><td className={`${th} w-[22mm]`}>{t('작성자')}</td><td className={`${td} text-center`}>{txt('writer_name')}</td><td className={`${th} w-[22mm]`}>{t('소속부서')}</td><td className={`${td} text-center`}>{txt('writer_dept')}</td><td className={`${th} w-[22mm]`}>{t('작성일')}</td><td className={`${td} text-center w-[30mm]`}>{date('write_date')}</td></tr>
              <tr><td className={th}>TITLE</td><td colSpan={5} className={td}>{txt('title')}</td></tr>
              <tr><td className={th}>MODEL</td><td className={`${td} text-center`}>{txt('model')}</td><td className={th}>PART NAME</td><td colSpan={3} className={td}>{txt('part_name')}</td></tr>
              <tr><td className={th}>{t('요청구분')}</td><td colSpan={5} className={td}>
                {REQ_TYPES.map(r => box((form.req_types || []).includes(r), () => set('req_types', (form.req_types || []).includes(r) ? form.req_types.filter((x: string) => x !== r) : [...(form.req_types || []), r]), r, 'req_types'))}
              </td></tr>
              <tr><td className={th}>{t('중요도')}</td><td colSpan={5} className={td}>
                {PRIORITIES.map(p => box(form.priority === p, () => set('priority', p), p, 'priority'))}
              </td></tr>
              <tr><td className={th}>{t('내용')}</td><td colSpan={5} className={`${td} h-[38mm] align-top`}>{area('content', 8)}</td></tr>
              <tr><td className={th}>{t('요청사항')}</td><td colSpan={5} className={`${td} h-[30mm] align-top`}>{area('request', 6)}</td></tr>
              <tr><td className={th}>{t('첨부문서')}</td><td colSpan={5} className={td}>
                {txt('attachments_note')}
                {(doc.files || []).length > 0 && <span className="ml-2 text-slate-600">{doc.files.map(f => f.name).join(', ')}</span>}
              </td></tr>
            </tbody>
          </table>

          <p className="mt-3 font-bold">2. {t('검토부서 작성')}</p>
          <table className="w-full border-collapse">
            <tbody>
              <tr><td className={`${th} w-[22mm]`}>{t('접수자')}</td><td className={`${td} text-center`}>{canEdit('receiver_name')
                ? <><input list="mr-users" value={form.receiver_name || ''} onChange={e => set('receiver_name', e.target.value)} className={inp} /><datalist id="mr-users">{userNames.map(n => <option key={n} value={n} />)}</datalist></>
                : (form.receiver_name || '')}</td><td className={`${th} w-[22mm]`}>{t('소속부서')}</td><td className={`${td} text-center`}>{txt('receiver_dept')}</td><td className={`${th} w-[22mm]`}>{t('접수일')}</td><td className={`${td} text-center w-[30mm]`}>{date('receive_date')}</td></tr>
              <tr><td className={th}>{t('검토 결과')}</td><td colSpan={5} className={td}>{['Approve', 'Reject'].map(r => box(form.review_result === r, () => set('review_result', form.review_result === r ? '' : r), r, 'review_result'))}</td></tr>
              <tr><td className={th}>{t('설계 변경 계획')}</td><td colSpan={5} className="border border-slate-800 p-0">
                {[['plan_start', '시 작 일 정'], ['plan_cert', '인정시험접수일정'], ['plan_done', '완 료 일 정'], ['plan_lead', '개 발 팀 장']].map(([k, l]) => (
                  <div key={k} className="flex border-b border-slate-300 last:border-b-0"><span className="w-[32mm] px-1.5 py-0.5 border-r border-slate-300">{t(l)} :</span><span className="flex-1 px-1.5 py-0.5">{k === 'plan_lead' ? txt(k) : date(k)}</span></div>
                ))}
              </td></tr>
              <tr><td className={th}>{t('합의 사항')}</td><td colSpan={5} className={`${td} h-[12mm] align-top`}>{area('agreement', 2)}</td></tr>
              <tr><td className={th}>Reject {t('사유')}</td><td colSpan={5} className={`${td} h-[12mm] align-top`}>{area('reject_reason', 2)}</td></tr>
              <tr><td className={th}>{t('개발 팀장')}</td><td colSpan={2} className={`${td} text-right`}><div className="flex items-center justify-end gap-2">{signCell('dev_lead', 'h-9')}<span className="text-slate-500">({t('서명')})</span></div></td><td className={th}>{t('검토일')}</td><td colSpan={2} className={`${td} text-center`}>{signs.dev_lead ? dot(signs.dev_lead.at?.slice(0, 10)) : date('dev_lead_date')}</td></tr>
              <tr><td className={th}>{t('개발 본부장')}</td><td colSpan={2} className={`${td} text-right`}><div className="flex items-center justify-end gap-2">{signCell('dev_head', 'h-9')}<span className="text-slate-500">({t('서명')})</span></div></td><td className={th}>{t('검토일')}</td><td colSpan={2} className={`${td} text-center`}>{signs.dev_head ? dot(signs.dev_head.at?.slice(0, 10)) : date('dev_head_date')}</td></tr>
            </tbody>
          </table>

          <table className="w-full border-collapse mt-4">
            <tbody>
              <tr><td rowSpan={2} className="bg-slate-500 text-white text-center font-bold border border-slate-800 w-[22mm]">{t('결론')}</td><td className={`${td} w-[32mm]`}>Design Change No</td><td className={td}>{txt('design_change_no')}</td></tr>
              <tr><td colSpan={2} className={`${td} h-[14mm] align-top`}>{area('conclusion', 2)}</td></tr>
            </tbody>
          </table>
        </>)}

        {/* ───────── 2페이지: 3. 설계변경 검토 사항 ───────── */}
        {page(2, <>
          <p className="font-bold">3. {t('설계변경 검토 사항')}</p>
          <table className="w-full border-collapse text-[9.5px] leading-tight">
            <thead><tr><th className={`${th} w-[22mm]`}>{t('담당 부서')}</th><th className={th}>{t('설계 변경 관련 고려사항')}</th><th className={`${th} w-[30mm]`}>{t('해당(확인) 유/무')}</th><th className={`${th} w-[55mm]`}>{t('의견')}</th></tr></thead>
            <tbody>
              {checklistRows.map(r => {
                const key = `${r.dept.trim()}|${r.it}`
                const v = (form.checklist || {})[key] || {}
                const setV = (nv: any) => setNested('checklist', key, { ...v, ...nv })
                return (
                  <tr key={key}>
                    {r.first && <td rowSpan={r.span} className={`${th} bg-slate-100`}>{r.dept.trim()}</td>}
                    <td className={tdc}>{r.it}</td>
                    <td className={`${tdc} text-center`}>{box(v.yn === '유', () => setV({ yn: v.yn === '유' ? '' : '유' }), t('유'), 'checklist')}{box(v.yn === '무', () => setV({ yn: v.yn === '무' ? '' : '무' }), t('무'), 'checklist')}</td>
                    <td className={tdc}>{canEdit('checklist') ? <input value={v.note || ''} onChange={e => setV({ note: e.target.value })} className={inp} /> : v.note}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </>)}

        {/* ───────── 3페이지: 4. 설계 변경 검토 회의 ───────── */}
        {page(3, <>
          <p className="font-bold border-b border-slate-800">4. {t('설계 변경 검토 회의')}</p>
          <table className="w-full border-collapse text-[10px]">
            <tbody>
              <tr><td className={`${th} w-[22mm]`}>{t('회의일시')}</td><td className={td}>{canEdit('meeting_date') ? <input type="datetime-local" value={form.meeting_date || ''} onChange={e => set('meeting_date', e.target.value)} className={inp} /> : (form.meeting_date || '').replace('T', ' ')}</td></tr>
              <tr><td className={th}>{t('참석자')}</td><td className={td}>{txt('attendees')}</td></tr>
            </tbody>
          </table>
          <table className="w-full border-collapse text-[10px] mt-1">
            <tbody>
              {MEETING.flatMap(([dept, items]) => items.map((it, i) => {
                const key = `${dept}|${it}`
                const v = (form.meeting || {})[key] || ''
                const isEtc = it === '기타'
                return (
                  <tr key={key}>
                    {i === 0 && <td rowSpan={items.length} className={`${th} w-[22mm]`}>{t(dept)}</td>}
                    <td className={`${td} text-center w-[60mm] ${isEtc ? 'h-[12mm]' : ''}`}>{t(it)}</td>
                    <td className={`${td} ${isEtc ? 'align-top' : ''}`}>
                      {canEdit('meeting')
                        ? (isEtc ? <textarea rows={2} value={v} onChange={e => setNested('meeting', key, e.target.value)} className={`${inp} resize-y`} /> : <input value={v} onChange={e => setNested('meeting', key, e.target.value)} className={inp} />)
                        : <span className="whitespace-pre-line">{v}</span>}
                    </td>
                  </tr>
                )
              }))}
            </tbody>
          </table>
        </>)}

        {/* ───────── 4페이지: 비고 ───────── */}
        {page(4, <>
          <table className="w-full border-collapse mt-1">
            <tbody><tr><td className={`${th} w-[22mm]`}>{t('비고')}</td><td className={`${td} h-[14mm] align-top`}>{area('remark', 4)}</td></tr></tbody>
          </table>
        </>)}

        {/* 💬 건별 댓글 (인쇄 안 됨) */}
        <div className="w-[210mm] mx-auto">
          <CommentThread targetType="doc" targetId={doc.id} myUserId={myUserId} isAdmin={isAdmin} onChanged={onCommentsChanged} />
        </div>
      </div>
    </div>,
    document.body
  )
}
