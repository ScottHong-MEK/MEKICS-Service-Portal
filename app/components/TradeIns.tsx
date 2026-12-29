'use client'

// 🔁 보상판매 관리
//  - TradeInsTab      : 목록 / 현황 / 등록 (사이드 메뉴 '보상판매')
//  - TradeInEditor    : 기존 장비 모델·S/N → 보상판매 장비 모델·S/N, 대리점, 병원, 라벨 제거 사진 (필수)
//  - PolicyManager    : 보상판매 기준표 (연도 / 기존 모델 → 보상판매 모델 / 공급가) — 마스터 관리자만 수정
//  - 기준표에 없는 모델 조합은 선택할 수 없고, 같은 기존 S/N 은 한 번만 등록됩니다.

import { useEffect, useMemo, useState } from 'react'
import * as XLSX from 'xlsx'
import { supabase } from '../lib/supabase'
import { useLang } from '../lib/i18n'
import { DealerPicker } from './Dealers'
import { HospitalPicker } from './HospitalPicker'

const BUCKET = 'trade-in-photos'
const MAX_FILE_MB = 20

export type TradeInPolicy = { id: string; year: number; old_model: string; new_model: string; price: number; note: string | null; active: boolean; sort: number }
export type PhotoKind = 'label' | 'install'
export type TradeInPhoto = { name: string; path: string; size: number; type: string; kind?: PhotoKind }
const kindOf = (p: TradeInPhoto): PhotoKind => p.kind || 'label'
export type TradeIn = {
  id: string; case_no: string; policy_id: string | null; year: number
  old_model: string; old_sn: string; new_model: string; new_sn: string; price: number | null
  dealer_code: string | null; dealer_name: string | null; requester: string | null; hospital_name: string; delivery_date: string | null
  photos: TradeInPhoto[]; note: string | null
  created_at: string; created_by: string | null; updated_at: string | null; updated_by: string | null
}

const won = (n: number | null | undefined) => (n == null ? '-' : `${n.toLocaleString('ko-KR')}`)
const thisYear = () => Number(new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }).slice(0, 4))
const Req = () => <span className="text-rose-500">*</span>

// ------------------------------------------------------------------
// 등록 / 수정
// ------------------------------------------------------------------
function TradeInEditor({ initial, policies, dealers, isAdmin, myUserId, userNames, onClose, onSaved }: {
  initial?: TradeIn | null; policies: TradeInPolicy[]; dealers: Record<string, string>
  isAdmin?: boolean; myUserId?: string | null; userNames: Record<string, string>
  onClose: () => void; onSaved: () => void
}) {
  const { t } = useLang()
  // 등록 연도 (현황 집계용) — 기준표는 연도 구분 없이 하나
  const year = initial?.year || thisYear()
  const [f, setF0] = useState({
    old_model: initial?.old_model || '', old_sn: initial?.old_sn || '',
    new_model: initial?.new_model || '', new_sn: initial?.new_sn || '',
    dealer_code: initial?.dealer_code || '', requester: initial?.requester || '', hospital_name: initial?.hospital_name || '',
    delivery_date: initial?.delivery_date || '', note: initial?.note || '',
  })
  const [photos, setPhotos] = useState<TradeInPhoto[]>(initial?.photos || [])
  const [newFiles, setNewFiles] = useState<Record<PhotoKind, File[]>>({ label: [], install: [] })
  const [removed, setRemoved] = useState<string[]>([])
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [dup, setDup] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  const setF = (p: Partial<typeof f>) => { setF0(prev => ({ ...prev, ...p })); setDirty(true) }

  // 기준표: 선택한 연도의 사용 중인 항목 (수정 중인 건의 기존 조합은 비활성이어도 보이게)
  const yearPolicies = policies.filter(p => p.active || p.id === initial?.policy_id)
  const oldModels = Array.from(new Set(yearPolicies.map(p => p.old_model)))
  const newOptions = yearPolicies.filter(p => p.old_model === f.old_model)
  const policy = newOptions.find(p => p.new_model === f.new_model) || null

  const checkDup = async (raw: string) => {
    const sn = raw.trim().toUpperCase()
    if (!sn) { setDup(null); return }
    const { data } = await supabase.from('trade_ins').select('id, case_no, dealer_name, hospital_name').ilike('old_sn', sn).maybeSingle()
    setDup(data && data.id !== initial?.id ? `${data.case_no} · ${data.dealer_name || '-'} · ${data.hospital_name || '-'}` : null)
  }

  useEffect(() => {
    const paths = photos.map(p => p.path)
    if (!paths.length) return
    supabase.storage.from(BUCKET).createSignedUrls(paths, 3600).then(({ data }) => {
      if (data) setUrls(Object.fromEntries(data.filter(x => x.signedUrl).map(x => [x.path as string, x.signedUrl as string])))
    })
  }, [photos])

  const close = () => { if (!dirty || confirm(t('저장하지 않은 내용이 있습니다. 닫을까요?'))) onClose() }

  const pickFiles = (kind: PhotoKind, list: File[]) => {
    const big = list.filter(x => x.size > MAX_FILE_MB * 1048576)
    if (big.length) alert(`${t('파일 1개당')} ${MAX_FILE_MB}MB ${t('까지 올릴 수 있습니다.')}\n${big.map(x => x.name).join(', ')}`)
    setNewFiles(prev => ({ ...prev, [kind]: list.filter(x => x.size <= MAX_FILE_MB * 1048576) })); setDirty(true)
  }
  const countOf = (kind: PhotoKind) => photos.filter(p => kindOf(p) === kind).length + newFiles[kind].length

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    const oldSn = f.old_sn.trim().toUpperCase(), newSn = f.new_sn.trim().toUpperCase()
    const missing: string[] = []
    if (!f.old_model) missing.push(t('기존 장비 모델'))
    if (!oldSn) missing.push(t('기존 장비 S/N'))
    if (!f.new_model || !policy) missing.push(t('보상판매 장비 모델'))
    if (!newSn) missing.push(t('보상판매 장비 S/N'))
    if (!f.dealer_code) missing.push(t('대리점'))
    if (!f.requester.trim()) missing.push(t('요청 담당자'))
    if (!f.hospital_name.trim()) missing.push(t('병원명'))
    if (countOf('install') === 0) missing.push(t('설치확인서'))
    if (countOf('label') === 0) missing.push(t('라벨 제거 사진'))
    if (missing.length) return alert(`${t('필수 입력 항목을 확인해 주세요')}:\n- ${missing.join('\n- ')}`)
    if (dup) return alert(`${t('이미 보상판매로 등록된 기존 장비 S/N 입니다')}: ${dup}`)
    setSaving(true)
    try {
      const base = {
        policy_id: policy!.id, year, old_model: f.old_model, old_sn: oldSn, new_model: f.new_model, new_sn: newSn,
        price: policy!.price, dealer_code: f.dealer_code, dealer_name: dealers[f.dealer_code] || null, requester: f.requester.trim(),
        hospital_name: f.hospital_name.trim(), delivery_date: f.delivery_date || null, note: f.note.trim() || null,
      }
      let id = initial?.id
      if (!id) {
        const { data, error } = await supabase.from('trade_ins').insert([{ ...base, photos: [] }]).select('id').single()
        if (error) throw error
        id = data.id
      }
      const uploaded: TradeInPhoto[] = []
      for (const [kind, file] of [...newFiles.label.map(x => ['label', x] as const), ...newFiles.install.map(x => ['install', x] as const)]) {
        const ext = (file.name.split('.').pop() || 'jpg').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8)
        const path = `${oldSn}/${id}/${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`
        const { error } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type || undefined })
        if (error) throw new Error(`${file.name}: ${error.message}`)
        uploaded.push({ name: file.name, path, size: file.size, type: file.type, kind })
      }
      if (removed.length) await supabase.storage.from(BUCKET).remove(removed)
      const { error } = await supabase.from('trade_ins').update({ ...base, photos: [...photos, ...uploaded] }).eq('id', id)
      if (error) throw error
      onSaved()
    } catch (err: any) {
      const msg = String(err.message || '')
      alert(msg.includes('trade_ins_old_sn_uq') ? t('이미 보상판매로 등록된 기존 장비 S/N 입니다') : `${t('저장 실패')}: ${msg}`)
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    if (!initial || !confirm(t('이 보상판매 건을 삭제할까요? 첨부된 사진도 함께 삭제됩니다.'))) return
    const { error } = await supabase.from('trade_ins').delete().eq('id', initial.id)
    if (error) return alert(`${t('삭제 실패')}: ${error.message}`)
    const paths = (initial.photos || []).map(p => p.path)
    if (paths.length) await supabase.storage.from(BUCKET).remove(paths)
    onSaved()
  }
  const canDelete = !!initial && (isAdmin || (!!myUserId && initial.created_by === myUserId))

  const input = 'w-full border border-slate-300 rounded-lg px-3 py-2 min-w-0'
  const label = 'block font-bold text-slate-700 mb-1 text-xs'
  const sec = 'border border-slate-200 rounded-xl p-4 space-y-3'

  return (
    <div className="fixed inset-0 bg-slate-900/60 flex items-center justify-center p-4 z-[70]">
      <form onSubmit={save} noValidate className="bg-white rounded-2xl w-[min(760px,96vw)] max-h-[94vh] overflow-y-auto p-6 space-y-4 text-sm shadow-2xl">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-lg font-black text-slate-800">{initial ? `${t('🔁 보상판매 수정')} · ${initial.case_no}` : t('🔁 보상판매 등록')}</h3>
            <p className="text-[11px] text-slate-400"><Req /> {t('표시는 필수 입력 항목입니다.')}</p>
          </div>
          <button type="button" onClick={close} className="text-slate-500 hover:text-slate-900 border border-slate-200 rounded-lg px-3 py-1 text-sm font-bold">{t('닫기')} ✕</button>
        </div>

        {!yearPolicies.length && <p className="text-xs text-rose-600 font-bold">{t('보상판매 기준이 없습니다. 기준표를 먼저 등록해 주세요.')}</p>}

        {/* 기존 장비 */}
        <div className={sec}>
          <p className="font-black text-slate-700 text-xs">① {t('기존 장비 (보상 대상)')}</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={label}>{t('모델')} <Req /></label>
              <select value={f.old_model} onChange={e => setF({ old_model: e.target.value, new_model: '' })} className={input}>
                <option value="">{t('선택')}</option>
                {oldModels.map(m => <option key={m} value={m}>{m}</option>)}
              </select>
            </div>
            <div>
              <label className={label}>S/N <Req /></label>
              <input value={f.old_sn} onChange={e => { setF({ old_sn: e.target.value.toUpperCase() }); setDup(null) }} onBlur={e => checkDup(e.target.value)} className={`${input} font-mono uppercase`} />
            </div>
          </div>
          {dup && <p className="bg-rose-50 border border-rose-200 rounded-lg p-2.5 text-xs text-rose-700 font-bold">⚠ {t('이미 보상판매로 등록된 기존 장비 S/N 입니다')}: {dup}</p>}
        </div>

        {/* 보상판매 장비 */}
        <div className={sec}>
          <p className="font-black text-slate-700 text-xs">② {t('보상판매 장비 (신규 납품)')}</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={label}>{t('모델')} <Req /></label>
              <select value={f.new_model} onChange={e => setF({ new_model: e.target.value })} disabled={!f.old_model} className={`${input} disabled:bg-slate-100`}>
                <option value="">{f.old_model ? t('선택') : t('기존 장비 모델을 먼저 선택')}</option>
                {newOptions.map(p => <option key={p.id} value={p.new_model}>{p.new_model}</option>)}
              </select>
            </div>
            <div>
              <label className={label}>S/N <Req /></label>
              <input value={f.new_sn} onChange={e => setF({ new_sn: e.target.value.toUpperCase() })} className={`${input} font-mono uppercase`} />
            </div>
          </div>
          {policy && (
            <p className="bg-blue-50 border border-blue-200 rounded-lg p-2.5 text-xs text-blue-800">
              {t('보상판매 공급가')}: <b className="text-base">{won(policy.price)}{t('원')}</b> <span className="text-blue-600">({t('부가세 별도')})</span>
              {policy.note && <span className="text-blue-600"> · {policy.note}</span>}
            </p>
          )}
        </div>

        {/* 대리점 / 병원 */}
        <div className={sec}>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={label}>{t('대리점')} <Req /></label>
              <DealerPicker dealers={dealers} value={f.dealer_code} onChange={code => setF({ dealer_code: code })} className={input} placeholder={t('대리점 이름 또는 코드로 검색')} />
            </div>
            <div>
              <label className={label}>{t('요청 담당자')} <Req /></label>
              <input value={f.requester} onChange={e => setF({ requester: e.target.value })} className={input} placeholder={t('대리점에서 요청한 사람')} />
            </div>
            <div>
              <label className={label}>{t('병원명')} <Req /></label>
              <HospitalPicker value={{ id: null, name: f.hospital_name }} dealers={dealers} allowUnknown onChange={v => setF({ hospital_name: v.name })} className={input} />
            </div>
            <div>
              <label className={label}>{t('납품일')}</label>
              <input type="date" value={f.delivery_date} onChange={e => setF({ delivery_date: e.target.value })} className={input} />
            </div>
          </div>
          <div><label className={label}>{t('비고')}</label><textarea rows={2} value={f.note} onChange={e => setF({ note: e.target.value })} className={`${input} resize-y`} /></div>
        </div>

        {/* 사진 */}
        {([
          { kind: 'install' as PhotoKind, title: t('설치확인서'), required: true, hint: t('보상판매 장비의 설치확인서를 휴대폰 사진이나 스캔본으로 올려 주세요.') },
          { kind: 'label' as PhotoKind, title: t('라벨 제거 사진'), required: true, hint: t('기존 장비의 시리얼 라벨을 제거한 뒤, 라벨을 제거한 장비와 떼어낸 시리얼 라벨이 함께 나오도록 사진을 찍어 올려 주세요.') },
        ]).map(sec => (
          <div key={sec.kind} className="space-y-2">
            <label className="block font-bold text-slate-700">{sec.title} {sec.required && <Req />}</label>
            <p className="bg-amber-50 border border-amber-200 rounded-lg p-2.5 text-xs text-amber-800">📷 {sec.hint}</p>
            {photos.some(p => kindOf(p) === sec.kind) && (
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                {photos.filter(p => kindOf(p) === sec.kind).map(p => (
                  <div key={p.path} className="relative border border-slate-200 rounded-lg overflow-hidden bg-slate-50">
                    {urls[p.path]
                      ? (p.type.startsWith('image/') ? <a href={urls[p.path]} target="_blank" rel="noreferrer"><img src={urls[p.path]} alt={p.name} className="w-full h-24 object-cover" /></a>
                        : <a href={urls[p.path]} target="_blank" rel="noreferrer" className="block p-2 text-xs text-blue-700 truncate">📄 {p.name}</a>)
                      : <div className="h-24 animate-pulse bg-slate-100" />}
                    <button type="button" onClick={() => { setPhotos(photos.filter(x => x.path !== p.path)); setRemoved([...removed, p.path]); setDirty(true) }}
                      className="absolute top-1 right-1 bg-white/90 hover:bg-rose-600 hover:text-white text-rose-600 rounded px-1.5 text-xs font-bold">✕</button>
                  </div>
                ))}
              </div>
            )}
            <input type="file" multiple accept="image/*,.pdf" onChange={e => pickFiles(sec.kind, Array.from(e.target.files || []))}
              className="w-full text-xs border-2 border-dashed border-slate-200 rounded-xl p-2" />
            {newFiles[sec.kind].length > 0 && <p className="text-xs text-blue-600">{t('추가할 파일')}: {newFiles[sec.kind].map(x => x.name).join(', ')}</p>}
          </div>
        ))}

        {initial && (
          <p className="text-[11px] text-slate-400">
            {t('등록')}: {userNames[initial.created_by || ''] || '-'} · {initial.created_at?.slice(0, 16).replace('T', ' ')}
            {initial.updated_at && <> · {t('최종 수정')}: {userNames[initial.updated_by || ''] || '-'} · {initial.updated_at.slice(0, 16).replace('T', ' ')}</>}
          </p>
        )}

        <div className="flex justify-between gap-2 pt-2 border-t">
          <div>{canDelete && <button type="button" onClick={remove} className="px-4 py-2 text-rose-600 border border-rose-200 hover:bg-rose-50 rounded-lg font-bold">{t('삭제')}</button>}</div>
          <div className="flex gap-2">
            <button type="button" onClick={close} className="px-5 py-2 bg-slate-100 rounded-lg font-bold">{t('취소')}</button>
            <button type="submit" disabled={saving} className="px-6 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-bold disabled:opacity-50">{saving ? t('저장 중...') : t('저장')}</button>
          </div>
        </div>
      </form>
    </div>
  )
}

// ------------------------------------------------------------------
// 기준표 (마스터 관리자만 수정)
// ------------------------------------------------------------------
function PolicyManager({ policies, isAdmin, onChanged }: { policies: TradeInPolicy[]; isAdmin?: boolean; onChanged: () => void }) {
  const { t } = useLang()
  const [draft, setDraft] = useState({ old_model: '', new_model: '', price: '', note: '' })
  const sorted = [...policies].sort((a, b) => a.sort - b.sort || a.old_model.localeCompare(b.old_model))

  const add = async () => {
    const price = Number(draft.price.replace(/[^0-9]/g, ''))
    if (!draft.old_model.trim() || !draft.new_model.trim() || !price) return alert(t('기존 모델, 보상판매 모델, 공급가를 모두 입력해 주세요.'))
    const { error } = await supabase.from('trade_in_policies').insert([{
      year: 0, old_model: draft.old_model.trim(), new_model: draft.new_model.trim(), price, note: draft.note.trim() || null,
      sort: (Math.max(0, ...policies.map(p => p.sort)) + 10),
    }])
    if (error) return alert(`${t('저장 실패')}: ${error.message}`)
    setDraft({ ...draft, old_model: '', new_model: '', price: '', note: '' }); onChanged()
  }
  const update = async (p: TradeInPolicy, patch: Partial<TradeInPolicy>) => {
    const { error } = await supabase.from('trade_in_policies').update(patch).eq('id', p.id)
    if (error) return alert(`${t('저장 실패')}: ${error.message}`)
    onChanged()
  }
  const cell = 'border border-slate-300 rounded px-2 py-1 w-full'

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        <p className="text-xs text-slate-500">{t('기존 모델과 보상판매 모델 조합별 공급가(부가세 별도)입니다. 등록 화면에서는 이 표에 있는 조합만 선택할 수 있습니다. 가격을 바꿔도 이미 등록된 건의 금액은 바뀌지 않습니다.')}</p>
      </div>
      <div className="overflow-x-auto border border-slate-200 rounded-xl">
        <table className="w-full text-left text-sm whitespace-nowrap">
          <thead className="bg-slate-100 text-slate-700">
            <tr><th className="p-2">{t('기존 모델')}</th><th className="p-2">{t('보상판매 모델')}</th><th className="p-2 text-right">{t('공급가(원, VAT 별도)')}</th><th className="p-2">{t('비고')}</th><th className="p-2">{t('사용')}</th></tr>
          </thead>
          <tbody>
            {sorted.map(p => (
              <tr key={p.id} className={`border-t border-slate-100 ${p.active ? '' : 'text-slate-400'}`}>
                <td className="p-2 font-bold">{p.old_model}</td>
                <td className="p-2">{p.new_model}</td>
                <td className="p-2 text-right font-mono">
                  {isAdmin ? <input defaultValue={p.price} onBlur={e => { const v = Number(e.target.value.replace(/[^0-9]/g, '')); if (v && v !== p.price) update(p, { price: v }) }} className={`${cell} text-right w-28`} /> : won(p.price)}
                </td>
                <td className="p-2">{isAdmin ? <input defaultValue={p.note || ''} onBlur={e => { if (e.target.value !== (p.note || '')) update(p, { note: e.target.value || null }) }} className={cell} /> : (p.note || '-')}</td>
                <td className="p-2">{isAdmin ? <input type="checkbox" checked={p.active} onChange={e => update(p, { active: e.target.checked })} /> : (p.active ? 'O' : '-')}</td>
              </tr>
            ))}
            {isAdmin && (
              <tr className="border-t-2 border-slate-200 bg-slate-50">
                <td className="p-2"><input value={draft.old_model} onChange={e => setDraft({ ...draft, old_model: e.target.value })} placeholder="MP1300" className={cell} /></td>
                <td className="p-2"><input value={draft.new_model} onChange={e => setDraft({ ...draft, new_model: e.target.value })} placeholder="MP12" className={cell} /></td>
                <td className="p-2"><input value={draft.price} onChange={e => setDraft({ ...draft, price: e.target.value })} placeholder="1000000" className={`${cell} text-right w-28`} /></td>
                <td className="p-2"><input value={draft.note} onChange={e => setDraft({ ...draft, note: e.target.value })} className={cell} /></td>
                <td className="p-2"><button onClick={add} className="bg-blue-600 text-white rounded px-3 py-1 text-xs font-bold">{t('추가')}</button></td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {!isAdmin && <p className="text-[11px] text-slate-400">{t('기준표 수정은 마스터 관리자만 할 수 있습니다.')}</p>}
    </div>
  )
}

// ------------------------------------------------------------------
// 목록 탭
// ------------------------------------------------------------------
export function TradeInsTab({ dealers, isAdmin, myUserId, userNames = {} }: {
  dealers: Record<string, string>; isAdmin?: boolean; myUserId?: string | null; userNames?: Record<string, string>
}) {
  const { t, lang } = useLang()
  const [rows, setRows] = useState<TradeIn[]>([])
  const [policies, setPolicies] = useState<TradeInPolicy[]>([])
  const [loading, setLoading] = useState(true)
  const [view, setView] = useState<'list' | 'policy'>('list')
  const [year, setYear] = useState<number | 'all'>('all')
  const [q, setQ] = useState('')
  const [editor, setEditor] = useState<{ initial?: TradeIn | null } | null>(null)

  const load = async () => {
    setLoading(true)
    const [{ data: r, error }, { data: p }] = await Promise.all([
      supabase.from('trade_ins').select('*').order('created_at', { ascending: false }).limit(5000),
      supabase.from('trade_in_policies').select('*').order('year', { ascending: false }).order('sort'),
    ])
    if (error) alert(`${t('불러오기 실패')}: ${error.message}`)
    setRows((r || []) as TradeIn[]); setPolicies((p || []) as TradeInPolicy[])
    setLoading(false)
  }
  useEffect(() => { load() }, [])   // eslint-disable-line react-hooks/exhaustive-deps

  const years = useMemo(() => Array.from(new Set([thisYear(), ...rows.map(r => r.year)])).sort((a, b) => b - a), [rows])
  const list = useMemo(() => {
    const k = q.trim().toLowerCase()
    return rows.filter(r => (year === 'all' || r.year === year) &&
      (!k || [r.case_no, r.old_sn, r.new_sn, r.old_model, r.new_model, r.dealer_name, r.requester, r.hospital_name].some(x => (x || '').toLowerCase().includes(k))))
  }, [rows, year, q])

  // 현황: 기존 → 보상판매 모델 조합별 / 대리점별
  const byCombo = useMemo(() => {
    const m = new Map<string, { n: number; sum: number }>()
    for (const r of list) { const k = `${r.old_model} → ${r.new_model}`; const v = m.get(k) || { n: 0, sum: 0 }; v.n++; v.sum += r.price || 0; m.set(k, v) }
    return Array.from(m.entries()).sort((a, b) => b[1].n - a[1].n)
  }, [list])
  const byDealer = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of list) m.set(r.dealer_name || '-', (m.get(r.dealer_name || '-') || 0) + 1)
    return Array.from(m.entries()).sort((a, b) => b[1] - a[1])
  }, [list])
  const total = list.reduce((s, r) => s + (r.price || 0), 0)

  const exportExcel = () => {
    const data = list.map(r => ({
      [t('접수번호')]: r.case_no, [t('등록일')]: r.created_at.slice(0, 10),
      [t('대리점')]: r.dealer_name || '', [t('요청 담당자')]: r.requester || '', [t('병원명')]: r.hospital_name,
      [t('기존 모델')]: r.old_model, [t('기존 S/N')]: r.old_sn, [t('보상판매 모델')]: r.new_model, [t('보상판매 S/N')]: r.new_sn,
      [t('공급가(원, VAT 별도)')]: r.price ?? '', [t('납품일')]: r.delivery_date || '', [t('라벨 제거 사진')]: (r.photos || []).filter(p => kindOf(p) === 'label').length, [t('설치확인서')]: (r.photos || []).filter(p => kindOf(p) === 'install').length, [t('비고')]: r.note || '',
      [t('등록자')]: userNames[r.created_by || ''] || '',
    }))
    const ws = XLSX.utils.json_to_sheet(data)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Trade-in')
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' })
    XLSX.writeFile(wb, lang === 'en' ? `[MEKICS] Trade-in_${today}.xlsx` : `[MEKICS] 보상판매_${today}.xlsx`)
  }

  const tabBtn = (k: typeof view, label: string) => (
    <button onClick={() => setView(k)} className={`px-4 py-2 rounded-lg text-sm font-bold ${view === k ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>{label}</button>
  )

  return (
    <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 space-y-4">
      <div className="flex items-center gap-3 flex-wrap">
        <h3 className="text-xl font-black text-slate-800">{t('🔁 보상판매')}</h3>
        <div className="flex gap-1">{tabBtn('list', t('처리 현황'))}{tabBtn('policy', t('기준표'))}</div>
        {view === 'list' && (
          <div className="ml-auto flex gap-2 flex-wrap">
            <select value={year} onChange={e => setYear(e.target.value === 'all' ? 'all' : Number(e.target.value))} className="border rounded-lg px-2 py-2 text-sm font-bold">
              <option value="all">{t('전체 연도')}</option>
              {years.map(y => <option key={y} value={y}>{y}</option>)}
            </select>
            <input value={q} onChange={e => setQ(e.target.value)} placeholder={t('S/N, 모델, 대리점, 병원으로 검색')} className="border rounded-lg px-3 py-2 text-sm w-64" />
            <button onClick={exportExcel} className="border border-emerald-600 text-emerald-700 hover:bg-emerald-50 text-sm font-bold px-4 py-2 rounded-lg">{t('엑셀 다운로드')}</button>
            <button onClick={() => setEditor({})} disabled={!policies.length} className="bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold px-4 py-2 rounded-lg disabled:opacity-50">{t('+ 보상판매 등록')}</button>
          </div>
        )}
      </div>

      {view === 'policy' && <PolicyManager policies={policies} isAdmin={isAdmin} onChanged={load} />}

      {view === 'list' && (
        <>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="border border-slate-200 rounded-xl p-4">
              <p className="text-xs font-bold text-slate-500">{t('보상판매 건수')}</p>
              <p className="text-3xl font-black text-slate-800">{list.length}<span className="text-base font-bold text-slate-400"> {t('건')}</span></p>
              <p className="text-xs text-slate-500 mt-1">{t('공급가 합계')} <b className="text-slate-700">{won(total)}{t('원')}</b> <span className="text-slate-400">({t('부가세 별도')})</span></p>
            </div>
            <div className="border border-slate-200 rounded-xl p-4">
              <p className="text-xs font-bold text-slate-500 mb-2">{t('모델별')}</p>
              {byCombo.length === 0 ? <p className="text-xs text-slate-400">-</p> : (
                <ul className="space-y-1 text-xs">{byCombo.slice(0, 6).map(([k, v]) => <li key={k} className="flex justify-between gap-2"><span className="truncate">{k}</span><b>{v.n}{t('건')}</b></li>)}</ul>
              )}
            </div>
            <div className="border border-slate-200 rounded-xl p-4">
              <p className="text-xs font-bold text-slate-500 mb-2">{t('대리점별')}</p>
              {byDealer.length === 0 ? <p className="text-xs text-slate-400">-</p> : (
                <ul className="space-y-1 text-xs">{byDealer.slice(0, 6).map(([k, n]) => <li key={k} className="flex justify-between gap-2"><span className="truncate">{k}</span><b>{n}{t('건')}</b></li>)}</ul>
              )}
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left text-sm whitespace-nowrap">
              <thead className="bg-slate-100 text-slate-700">
                <tr>
                  <th className="p-3">{t('접수번호')}</th><th className="p-3">{t('등록일')}</th><th className="p-3">{t('대리점')}</th><th className="p-3">{t('병원명')}</th>
                  <th className="p-3">{t('기존 장비')}</th><th className="p-3">{t('보상판매 장비')}</th><th className="p-3 text-right">{t('공급가(원, VAT 별도)')}</th><th className="p-3">{t('납품일')}</th><th className="p-3">{t('사진')}</th><th className="p-3">{t('설치확인서')}</th>
                </tr>
              </thead>
              <tbody>
                {loading && <tr><td colSpan={10} className="p-6 text-center text-slate-400">{t('불러오는 중...')}</td></tr>}
                {!loading && list.length === 0 && <tr><td colSpan={10} className="p-6 text-center text-slate-400">{t('등록된 보상판매 건이 없습니다.')}</td></tr>}
                {list.map(r => (
                  <tr key={r.id} onClick={() => setEditor({ initial: r })} className="border-t border-slate-100 hover:bg-blue-50 cursor-pointer">
                    <td className="p-3 font-mono font-bold">{r.case_no}</td>
                    <td className="p-3 font-mono">{r.created_at.slice(0, 10)}</td>
                    <td className="p-3 max-w-[160px] truncate">{r.dealer_name || '-'}{r.requester && <span className="text-slate-400 text-xs"> · {r.requester}</span>}</td>
                    <td className="p-3 max-w-[200px] truncate">{r.hospital_name}</td>
                    <td className="p-3"><span className="font-bold">{r.old_model}</span> <span className="font-mono text-slate-500">{r.old_sn}</span></td>
                    <td className="p-3"><span className="font-bold">{r.new_model}</span> <span className="font-mono text-slate-500">{r.new_sn}</span></td>
                    <td className="p-3 text-right font-mono">{won(r.price)}</td>
                    <td className="p-3 font-mono">{r.delivery_date || '-'}</td>
                    <td className="p-3">{(r.photos || []).filter(p => kindOf(p) === 'label').length ? `📷 ${(r.photos || []).filter(p => kindOf(p) === 'label').length}` : <span className="text-rose-500 text-xs font-bold">{t('없음')}</span>}</td>
                    <td className="p-3">{(r.photos || []).some(p => kindOf(p) === 'install') ? '🧾 O' : <span className="text-slate-400 text-xs">-</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {editor && (
        <TradeInEditor initial={editor.initial} policies={policies} dealers={dealers} isAdmin={isAdmin} myUserId={myUserId} userNames={userNames}
          onClose={() => setEditor(null)} onSaved={() => { setEditor(null); load() }} />
      )}
    </div>
  )
}
