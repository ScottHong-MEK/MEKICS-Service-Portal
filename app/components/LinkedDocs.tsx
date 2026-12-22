'use client'

// 📎 고객불만 처리서 / MR 접수증
//  - DocEditorModal : 등록 / 수정 (번호, 제목, 접수일, 상태, 내용, 첨부파일)
//  - DocViewerModal : 내용 + 첨부파일 미리보기 + 연계된 서비스 이력
//  - LinkPicker     : 서비스 이력에 연계 (검색해서 추가 / 해제 / 새로 등록)
//  - DocsTab        : 전체 목록 (사이드 메뉴 '고객불만 / MR')

import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useLang } from '../lib/i18n'
import { MR_STATUSES, isTempMrNo } from './MrForm'
import { CommentThread } from './Comments'
import { notifyDoc } from '../lib/notify'

export type DocFile = { name: string; path: string; size: number; type: string }
export type LinkedDoc = {
  id: string; doc_type: 'complaint' | 'mr'; doc_no: string; title: string
  doc_date: string | null; status: string | null; summary: string | null; files: DocFile[]
  created_at: string; created_by: string | null; updated_at?: string
  form?: any                     // MR 웹 양식 내용
  // 고객불만 QA 승인 / 초도불량 교체 장비 (값은 DB 트리거가 승인자만 바꿀 수 있게 보호)
  replacement_serial?: string | null
  qa_approval?: 'none' | 'pending' | 'approved' | 'rejected'
  qa_approval_name?: string | null; qa_approval_at?: string | null; qa_approval_comment?: string | null
}

const BUCKET = 'linked-docs'
export const DOC_TYPE_LABEL: Record<string, string> = { complaint: '고객불만', mr: 'MR' }
export const DOC_STATUS: Record<string, string[]> = { complaint: ['접수', '검토중', 'MR 진행', '조치완료', '종결'], mr: MR_STATUSES }
const typeCls = (t: string) => t === 'complaint' ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-violet-50 text-violet-700 border-violet-200'
const showNo = (d: LinkedDoc) => d.doc_type === 'mr' && isTempMrNo(d.doc_no) ? '(번호 부여 예정)' : d.doc_no
// 작성자 / 접수 담당자 (MR 양식 또는 등록 정보)
const writerOf = (d: LinkedDoc) => d.form?.writer_name || ''
const handlerOf = (d: LinkedDoc) => d.form?.receiver_name || ''
const fmtSize = (n: number) => n > 1048576 ? `${(n / 1048576).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`

export function DocTypeBadge({ type }: { type: string }) {
  const { t } = useLang()
  return <span className={`px-2 py-0.5 rounded text-[11px] font-bold border whitespace-nowrap ${typeCls(type)}`}>{t(DOC_TYPE_LABEL[type] || type)}</span>
}

// ------------------------------------------------------------------
// 연계 선택기
// ------------------------------------------------------------------
export function LinkPicker({ docs, linkedIds, onAdd, onRemove, onCreate, onOpen, disabled }: {
  docs: LinkedDoc[]; linkedIds: string[]
  onAdd: (id: string) => void; onRemove: (id: string) => void
  onCreate: () => void; onOpen: (d: LinkedDoc) => void; disabled?: boolean
}) {
  const { t } = useLang()
  const [q, setQ] = useState('')
  const [type, setType] = useState<'all' | 'complaint' | 'mr'>('all')
  const linked = docs.filter(d => linkedIds.includes(d.id))
  const results = useMemo(() => {
    const k = q.trim().toLowerCase()
    return docs.filter(d => !linkedIds.includes(d.id) && (type === 'all' || d.doc_type === type)
      && (!k || d.doc_no.toLowerCase().includes(k) || d.title.toLowerCase().includes(k) || (d.summary || '').toLowerCase().includes(k)))
      .slice(0, 8)
  }, [docs, linkedIds, q, type])

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 text-sm">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="font-bold text-slate-800">{t('🔗 고객불만 / MR 연계')}</span>
        <span className="text-[11px] text-slate-400">{linked.length === 0 ? t('연계 없음 = 단순건') : `${linked.length}${t('건 연계됨')}`}</span>
      </div>

      {linked.length > 0 && (
        <ul className="space-y-1.5">
          {linked.map(d => (
            <li key={d.id} className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5">
              <DocTypeBadge type={d.doc_type} />
              <button type="button" onClick={() => onOpen(d)} className="font-mono font-bold text-blue-700 hover:underline">{t(showNo(d))}</button>
              <span className="truncate text-slate-700 flex-1">{d.title}</span>
              {d.files?.length > 0 && <span className="text-[11px] text-slate-400">📎{d.files.length}</span>}
              {!disabled && <button type="button" onClick={() => onRemove(d.id)} className="text-slate-400 hover:text-rose-600 text-xs font-bold px-1" title={t('연계 해제')}>✕</button>}
            </li>
          ))}
        </ul>
      )}

      {!disabled && (
        <>
          <div className="flex gap-2">
            <select value={type} onChange={e => setType(e.target.value as any)} className="border rounded-lg px-2 py-1.5 text-xs font-bold">
              <option value="all">{t('전체')}</option><option value="complaint">{t('고객불만')}</option><option value="mr">MR</option>
            </select>
            <input value={q} onChange={e => setQ(e.target.value)} placeholder={t('번호 또는 제목으로 검색')} className="flex-1 border rounded-lg px-3 py-1.5 text-xs" />
            <button type="button" onClick={onCreate} className="bg-slate-800 hover:bg-slate-900 text-white rounded-lg px-3 py-1.5 text-xs font-bold whitespace-nowrap">{t('+ 새로 등록')}</button>
          </div>
          {results.length > 0 ? (
            <ul className="border border-slate-100 rounded-lg divide-y divide-slate-100 max-h-56 overflow-y-auto">
              {results.map(d => (
                <li key={d.id} className="flex items-center gap-2 px-2.5 py-1.5 hover:bg-blue-50">
                  <DocTypeBadge type={d.doc_type} />
                  <button type="button" onClick={() => onOpen(d)} className="font-mono font-bold text-slate-700 hover:underline">{t(showNo(d))}</button>
                  <span className="truncate text-slate-600 flex-1">{d.title}</span>
                  <span className="text-[11px] text-slate-400">{d.status ? t(d.status) : ''}</span>
                  <button type="button" onClick={() => onAdd(d.id)} className="bg-blue-600 hover:bg-blue-700 text-white rounded px-2 py-0.5 text-[11px] font-bold">{t('연계')}</button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[11px] text-slate-400">{docs.length === 0 ? t("등록된 고객불만/MR이 없습니다. '+ 새로 등록'으로 먼저 등록하세요.") : t('검색 결과가 없습니다.')}</p>
          )}
        </>
      )}
    </div>
  )
}

// ------------------------------------------------------------------
// 등록 / 수정
// ------------------------------------------------------------------
export function DocEditorModal({ initial, defaultType, onClose, onSaved, canAssignNo, userNames = [], myName = '' }: {
  initial?: LinkedDoc | null; defaultType?: 'complaint' | 'mr'
  onClose: () => void; onSaved: (d: LinkedDoc) => void
  canAssignNo?: boolean; userNames?: string[]; myName?: string
}) {
  const { t } = useLang()
  const [form, setForm] = useState({
    doc_type: (initial?.doc_type || defaultType || 'complaint') as 'complaint' | 'mr',
    doc_no: initial?.doc_no || '', title: initial?.title || '',
    doc_date: initial?.doc_date || new Date().toISOString().slice(0, 10),
    status: initial?.status || '접수', summary: initial?.summary || '',
    writer_name: initial?.form?.writer_name || (initial ? '' : myName), receiver_name: initial?.form?.receiver_name || '',
  })
  // MR 번호는 품질보증만 입력 (그 외에는 임시 번호로 저장)
  const noLocked = form.doc_type === 'mr' && !canAssignNo
  const [files, setFiles] = useState<DocFile[]>(initial?.files || [])
  const [newFiles, setNewFiles] = useState<File[]>([])
  const [removed, setRemoved] = useState<string[]>([])
  const [saving, setSaving] = useState(false)

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if ((!noLocked && !form.doc_no.trim()) || !form.title.trim()) return alert(t('번호와 제목을 입력해 주세요.'))
    setSaving(true)
    try {
      const { writer_name, receiver_name, ...rest } = form
      const docNo = noLocked ? (initial?.doc_no || `MR-임시-${Date.now()}`) : form.doc_no.trim()
      const base = { ...rest, doc_no: docNo, title: form.title.trim(), summary: form.summary.trim() || null, doc_date: form.doc_date || null,
        form: { ...(initial?.form || {}), writer_name: writer_name.trim(), receiver_name: receiver_name.trim() } }
      let id = initial?.id
      if (!id) {
        const { data, error } = await supabase.from('linked_docs').insert([{ ...base, files: [] }]).select().single()
        if (error) throw error
        id = data.id
      }
      const uploaded: DocFile[] = []
      for (const f of newFiles) {
        const ext = (f.name.split('.').pop() || 'bin').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8)
        const path = `${id}/${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`
        const { error } = await supabase.storage.from(BUCKET).upload(path, f, { contentType: f.type || undefined })
        if (error) throw new Error(`${f.name}: ${error.message}`)
        uploaded.push({ name: f.name, path, size: f.size, type: f.type })
      }
      if (removed.length) await supabase.storage.from(BUCKET).remove(removed)
      const { data, error } = await supabase.from('linked_docs').update({ ...base, files: [...files, ...uploaded] }).eq('id', id).select().single()
      if (error) throw error
      notifyDoc(id)
      onSaved(data as LinkedDoc)
    } catch (err: any) {
      alert(`${t('저장 실패')}: ${/duplicate|unique/i.test(err.message) ? t('이미 등록된 번호입니다.') : err.message}`)
    } finally {
      setSaving(false)
    }
  }

  const input = 'w-full border border-slate-300 rounded-lg px-3 py-2'
  return (
    <div className="fixed inset-0 bg-slate-900/60 flex items-center justify-center p-4 z-[70]">
      <form onSubmit={save} className="bg-white rounded-2xl w-[min(720px,96vw)] max-h-[92vh] overflow-y-auto p-6 space-y-4 text-sm shadow-2xl">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-black text-slate-800">{initial ? t('📎 고객불만 / MR 수정') : t('📎 고객불만 / MR 등록')}</h3>
          <button type="button" onClick={onClose} className="text-slate-500 hover:text-slate-900 border border-slate-200 rounded-lg px-3 py-1 text-sm font-bold">{t('닫기')} ✕</button>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block font-bold text-slate-700 mb-1">{t('구분')}</label>
            <select value={form.doc_type} onChange={e => setForm({ ...form, doc_type: e.target.value as any, status: '접수' })} className={input}>
              <option value="complaint">{t('고객불만 처리서')}</option><option value="mr">{t('MR 접수증')}</option>
            </select>
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">{form.doc_type === 'mr' ? t('MR 번호') : t('고객불만 접수번호')}</label>
            {noLocked
              ? <div className={`${input} bg-slate-50 text-slate-500 text-xs`}>{initial && !isTempMrNo(initial.doc_no) ? initial.doc_no : t('품질보증에서 부여합니다')}</div>
              : <input required value={form.doc_no} onChange={e => setForm({ ...form, doc_no: e.target.value })} className={`${input} font-mono`} placeholder={form.doc_type === 'mr' ? 'MR-2026-0xx' : 'CC-2026-0xx'} />}
          </div>
          <div className="col-span-2">
            <label className="block font-bold text-slate-700 mb-1">{t('제목')}</label>
            <input required value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} className={input} />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">{t('작성자')}</label>
            <input list="doc-users" value={form.writer_name} onChange={e => setForm({ ...form, writer_name: e.target.value })} className={input} />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">{t('접수 담당자')}</label>
            <input list="doc-users" value={form.receiver_name} onChange={e => setForm({ ...form, receiver_name: e.target.value })} className={input} placeholder={t('예: 황성준')} />
            <datalist id="doc-users">{userNames.map(n => <option key={n} value={n} />)}</datalist>
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">{t('접수일')}</label>
            <input type="date" value={form.doc_date} onChange={e => setForm({ ...form, doc_date: e.target.value })} className={input} />
          </div>
          <div>
            <label className="block font-bold text-slate-700 mb-1">{t('상태')}</label>
            <select value={form.status} onChange={e => setForm({ ...form, status: e.target.value })} className={input}>
              {DOC_STATUS[form.doc_type].map(s => <option key={s} value={s}>{t(s)}</option>)}
            </select>
          </div>
        </div>
        <div>
          <label className="block font-bold text-slate-700 mb-1">{t('내용')}</label>
          <textarea rows={6} value={form.summary} onChange={e => setForm({ ...form, summary: e.target.value })} className={`${input} resize-y`}
            placeholder={form.doc_type === 'mr' ? t('요청 내용 / 대상 모델 / 검토 결과 등') : t('불만 내용 / 원인 / 조치 / 재발방지 등')} />
        </div>
        <div className="space-y-2">
          <label className="block font-bold text-slate-700">{t('첨부파일 (처리서 · 접수증 PDF, 사진 등)')}</label>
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
          {newFiles.length > 0 && <p className="text-xs text-blue-600">{t('추가할 파일')}: {newFiles.map(f => f.name).join(', ')}</p>}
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
// 보기 (내용 + 첨부 미리보기 + 연계된 서비스 이력)
// ------------------------------------------------------------------
export function DocViewerModal({ doc, onClose, onEdit, onOpenCase, onOpenMr, myUserId, isAdmin, onCommentsChanged, onDeleted, extra }: {
  doc: LinkedDoc; onClose: () => void; onEdit?: () => void; onOpenCase?: (caseId: string) => void; onOpenMr?: () => void
  myUserId?: string | null; isAdmin?: boolean; onCommentsChanged?: () => void; onDeleted?: () => void
  extra?: React.ReactNode        // MR: 관련 고객불만 등 추가 영역
}) {
  const { t } = useLang()
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [preview, setPreview] = useState<DocFile | null>(null)
  const [cases, setCases] = useState<any[]>([])

  useEffect(() => {
    (async () => {
      const paths = (doc.files || []).map(f => f.path)
      if (paths.length) {
        const { data } = await supabase.storage.from(BUCKET).createSignedUrls(paths, 3600)
        if (data) setUrls(Object.fromEntries(data.filter(x => x.signedUrl).map(x => [x.path as string, x.signedUrl as string])))
      }
      setPreview((doc.files || []).find(f => f.type === 'application/pdf' || f.type.startsWith('image/')) || null)
      const { data: links } = await supabase.from('service_case_links')
        .select('case_id, service_cases(id, case_number, serial_number, hospital_name, symptom, qa_status, created_at)').eq('doc_id', doc.id)
      setCases((links || []).map((l: any) => l.service_cases).filter(Boolean))
    })()
  }, [doc])

  // 🗑 삭제: 본인이 등록한 문서만, 관리자는 전부
  const canDelete = !!onDeleted && (isAdmin || (!!myUserId && (doc as any).created_by === myUserId))
  const remove = async () => {
    const label = `${t(showNo(doc))} · ${doc.title}`
    const linked = cases.length ? `\n${t('연결된 서비스 이력')} ${cases.length}${t('건과의 연결도 해제됩니다. (서비스 이력은 남습니다)')}` : ''
    if (!confirm(`${label}\n\n${t('이 문서를 삭제하시겠습니까? 첨부 파일과 댓글도 함께 삭제됩니다.')}${linked}`)) return
    const { data, error } = await supabase.from('linked_docs').delete().eq('id', doc.id).select('id')
    if (error) return alert(`${t('삭제 실패')}: ${error.message}`)
    if (!data || data.length === 0) return alert(t('삭제 권한이 없습니다. 본인이 등록한 문서만 삭제할 수 있습니다.'))
    const paths = (doc.files || []).map(f => f.path)
    if (paths.length) await supabase.storage.from(BUCKET).remove(paths)
    onDeleted?.()
  }

  const pUrl = preview ? urls[preview.path] : ''
  return (
    <div className="fixed inset-0 bg-slate-900/60 flex items-center justify-center p-4 z-[70]">
      <div style={{ resize: 'both' }} className="bg-white rounded-2xl w-[min(1000px,96vw)] h-[90vh] max-w-[98vw] max-h-[98vh] overflow-y-auto overflow-x-hidden p-6 space-y-4 text-sm shadow-2xl">
        <div className="flex items-center gap-2 flex-wrap">
          <DocTypeBadge type={doc.doc_type} />
          <h3 className="text-lg font-black text-slate-800"><span className="font-mono">{t(showNo(doc))}</span> · {doc.title}</h3>
          <div className="ml-auto flex gap-2">
            {doc.doc_type === 'mr' && onOpenMr && <button onClick={onOpenMr} className="bg-violet-600 hover:bg-violet-700 text-white rounded-lg px-3 py-1 text-sm font-bold">{t('📝 MR 양식 열기 / 인쇄')}</button>}
            {onEdit && <button onClick={onEdit} className="border border-slate-200 hover:bg-slate-100 rounded-lg px-3 py-1 text-sm font-bold">{t('✏️ 수정')}</button>}
            {canDelete && <button onClick={remove} className="border border-rose-200 text-rose-600 hover:bg-rose-50 rounded-lg px-3 py-1 text-sm font-bold">{t('🗑 삭제')}</button>}
            <button onClick={onClose} className="text-slate-500 hover:text-slate-900 border border-slate-200 rounded-lg px-3 py-1 text-sm font-bold">{t('닫기')} ✕</button>
          </div>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs">
          <div><p className="text-slate-500">{t('구분')}</p><p className="font-bold">{doc.doc_type === 'mr' ? t('MR 접수증') : t('고객불만 처리서')}</p></div>
          <div><p className="text-slate-500">{t('접수일')}</p><p className="font-bold font-mono">{doc.doc_date || '-'}</p></div>
          <div><p className="text-slate-500">{t('상태')}</p><p className="font-bold">{doc.status ? t(doc.status) : '-'}</p></div>
          <div><p className="text-slate-500">{t('연계된 서비스 이력')}</p><p className="font-bold">{cases.length}{t('건')}</p></div>
          <div><p className="text-slate-500">{t('작성자')}</p><p className="font-bold">{writerOf(doc) || '-'}</p></div>
          <div><p className="text-slate-500">{t('접수 담당자')}</p><p className="font-bold">{handlerOf(doc) || '-'}</p></div>
        </div>
        <div>
          <p className="font-bold text-slate-700 mb-1">{t('내용')}</p>
          <div className="whitespace-pre-line border border-slate-200 rounded-xl p-3 min-h-[60px]">{doc.summary || '-'}</div>
        </div>
        <div>
          <p className="font-bold text-slate-700 mb-1">{t('첨부파일')}</p>
          {(doc.files || []).length === 0 ? <p className="text-xs text-slate-400">{t('첨부파일이 없습니다.')}</p> : (
            <div className="flex flex-wrap gap-2 mb-2">
              {doc.files.map(f => (
                <div key={f.path} className={`flex items-center gap-2 border rounded-lg px-2.5 py-1.5 text-xs ${preview?.path === f.path ? 'border-blue-400 bg-blue-50' : 'border-slate-200'}`}>
                  <button onClick={() => setPreview(f)} className="font-bold hover:underline">📄 {f.name}</button>
                  {urls[f.path] && <a href={urls[f.path]} target="_blank" rel="noreferrer" className="text-blue-600 underline">{t('열기')}</a>}
                </div>
              ))}
            </div>
          )}
          {preview && pUrl && (
            preview.type.startsWith('image/')
              ? <img src={pUrl} alt={preview.name} className="max-w-full max-h-[600px] border rounded-xl mx-auto" />
              : preview.type === 'application/pdf'
                ? <iframe src={pUrl} title={preview.name} className="w-full h-[600px] border rounded-xl" />
                : null
          )}
        </div>
        <div>
          <p className="font-bold text-slate-700 mb-1">{t('연계된 서비스 이력')}</p>
          {cases.length === 0 ? <p className="text-xs text-slate-400">{t('연계된 서비스 이력이 없습니다.')}</p> : (
            <table className="w-full text-xs border border-slate-200">
              <thead className="bg-slate-100"><tr><th className="p-2 text-left">{t('접수번호')}</th><th className="p-2 text-left">{t('시리얼 번호')}</th><th className="p-2 text-left">{t('병원/대리점')}</th><th className="p-2 text-left">{t('증상')}</th><th className="p-2 text-left">{t('QA 결재')}</th></tr></thead>
              <tbody>
                {cases.map(c => (
                  <tr key={c.id} className="border-t border-slate-100">
                    <td className="p-2 font-mono font-bold">{onOpenCase ? <button onClick={() => onOpenCase(c.id)} className="text-rose-600 hover:underline">{c.case_number}</button> : c.case_number}</td>
                    <td className="p-2 font-mono">{c.serial_number}</td><td className="p-2">{c.hospital_name || '-'}</td>
                    <td className="p-2 truncate max-w-[240px]">{c.symptom || '-'}</td><td className="p-2">{c.qa_status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        {extra}
        {/* 💬 건별 댓글 */}
        <CommentThread targetType="doc" targetId={doc.id} myUserId={myUserId} isAdmin={isAdmin} onChanged={onCommentsChanged} />
      </div>
    </div>
  )
}

// ------------------------------------------------------------------
// 목록 탭
// ------------------------------------------------------------------
export function DocsTab({ docs, linkCounts, commentCounts = {}, onCreate, onOpen, onCreateMr, onlyMr, complaintCounts = {} }: {
  docs: LinkedDoc[]; linkCounts: Record<string, number>; commentCounts?: Record<string, number>; onCreate?: () => void; onOpen: (d: LinkedDoc) => void; onCreateMr?: () => void
  onlyMr?: boolean                          // MR 메뉴: MR 만 표시 (고객불만은 별도 메뉴)
  complaintCounts?: Record<string, number>  // MR 별 관련 고객불만 수
}) {
  const { t } = useLang()
  const [type, setType] = useState<'all' | 'complaint' | 'mr'>(onlyMr ? 'mr' : 'all')
  const [q, setQ] = useState('')
  const [handler, setHandler] = useState('all')
  const handlers = Array.from(new Set(docs.map(handlerOf).filter(Boolean))).sort()
  const list = docs.filter(d => (type === 'all' || d.doc_type === type) &&
    (handler === 'all' || (handler === '-' ? !handlerOf(d) : handlerOf(d) === handler)) &&
    (!q.trim() || [d.doc_no, d.title, d.summary || ''].some(x => x.toLowerCase().includes(q.trim().toLowerCase()))))
  return (
    <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 space-y-4">
      <div className="flex items-center gap-3 flex-wrap">
        <h3 className="text-xl font-black text-slate-800">{onlyMr ? t('📝 MR') : t('📎 고객불만 / MR')}</h3>
        <span className="text-sm bg-slate-100 px-3 py-1 rounded-lg font-bold">{t('총')} {list.length}{t('건')}</span>
        <div className="ml-auto flex gap-2">
          {!onlyMr && (
            <select value={type} onChange={e => setType(e.target.value as any)} className="border rounded-lg px-2 py-2 text-sm font-bold">
              <option value="all">{t('전체')}</option><option value="complaint">{t('고객불만')}</option><option value="mr">MR</option>
            </select>
          )}
          <select value={handler} onChange={e => setHandler(e.target.value)} className="border rounded-lg px-2 py-2 text-sm font-bold">
            <option value="all">{t('접수 담당자: 전체')}</option>
            {handlers.map(h => <option key={h} value={h}>{h}</option>)}
            <option value="-">{t('담당자 미지정')}</option>
          </select>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder={t('번호 또는 제목으로 검색')} className="border rounded-lg px-3 py-2 text-sm w-64" />
          {onCreateMr && <button onClick={onCreateMr} className="bg-violet-600 hover:bg-violet-700 text-white text-sm font-bold px-4 py-2 rounded-lg">{t('📝 MR 작성')}</button>}
          {onCreate && <button onClick={onCreate} className="bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold px-4 py-2 rounded-lg">{t('+ 새로 등록')}</button>}
        </div>
      </div>
      {onlyMr && <p className="text-xs text-slate-500">{t('품질회의에서 MR 로 결정된 건만 등록합니다. 대리점 요청·불편사항은 고객불만 메뉴에서 접수 후 검토합니다.')}</p>}
      <div className="overflow-x-auto border border-slate-200 rounded-xl">
        <table className="w-full text-left text-sm whitespace-nowrap">
          <thead className="bg-slate-100 text-slate-700">
            <tr><th className="p-3">{t('구분')}</th><th className="p-3">{t('번호')}</th><th className="p-3">{t('제목')}</th><th className="p-3">{t('접수일')}</th><th className="p-3">{t('작성자')}</th><th className="p-3">{t('접수 담당자')}</th><th className="p-3">{t('상태')}</th><th className="p-3">{t('첨부')}</th><th className="p-3">{t('연계 서비스')}</th>{onlyMr && <th className="p-3">{t('관련 고객불만')}</th>}</tr>
          </thead>
          <tbody>
            {list.length === 0 && <tr><td colSpan={onlyMr ? 10 : 9} className="p-6 text-center text-slate-400">{onlyMr ? t('등록된 MR이 없습니다.') : t('등록된 고객불만/MR이 없습니다.')}</td></tr>}
            {list.map(d => (
              <tr key={d.id} onClick={() => onOpen(d)} className="border-t border-slate-100 hover:bg-blue-50 cursor-pointer">
                <td className="p-3"><DocTypeBadge type={d.doc_type} /></td>
                <td className={`p-3 font-mono font-bold ${d.doc_type === 'mr' && isTempMrNo(d.doc_no) ? 'text-amber-600 text-xs' : 'text-blue-700'}`}>{t(showNo(d))}</td>
                <td className="p-3 max-w-md truncate">{d.title}{commentCounts[d.id] ? <span className="ml-2 text-[11px] font-bold text-slate-500">💬{commentCounts[d.id]}</span> : null}{d.doc_type === 'mr' && d.form && Object.keys(d.form).length > 0 && <span className="ml-2 text-[10px] bg-violet-50 text-violet-700 border border-violet-200 rounded px-1.5">{t('양식')}{d.form?.signs?.approved ? ' ✔' : ''}</span>}</td>
                <td className="p-3 font-mono text-slate-600">{d.doc_date || '-'}</td>
                <td className="p-3">{writerOf(d) || '-'}</td>
                <td className="p-3 font-bold">{handlerOf(d) || <span className="text-slate-300 font-normal">{t('미지정')}</span>}</td>
                <td className="p-3">{d.status ? t(d.status) : '-'}</td>
                <td className="p-3 text-slate-500">{d.files?.length ? `📎 ${d.files.length}` : '-'}</td>
                <td className="p-3 font-bold">{linkCounts[d.id] || 0}{t('건')}</td>
                {onlyMr && <td className="p-3 font-bold">{complaintCounts[d.id] ? `${complaintCounts[d.id]}${t('건')}` : '-'}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
