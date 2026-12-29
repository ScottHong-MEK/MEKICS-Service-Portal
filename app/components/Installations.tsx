'use client'

// 🧾 설치확인서 (MSF-751-001 Rev.02 / Declaration of installation)
//  - InstallEditorModal : 등록 / 수정 — 종이 양식과 같은 항목 + 스캔본(PDF·사진) 첨부
//  - InstallationsTab   : 전체 목록 (사이드 메뉴 '설치확인서')
//  - warrantyOf         : 보증 기간 계산 (설치확인서 → 출고일 → 제조일 순서, 기본 2년)

import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useLang } from '../lib/i18n'
import { HospitalPicker } from './HospitalPicker'

const BUCKET = 'install-certs'
const MAX_FILE_MB = 20
export const WARRANTY_YEARS = 2

export type CertFile = { name: string; path: string; size: number; type: string }
export type SwVer = { name: string; version: string }
export type InstallForm = {
  product_name?: string; hw_option?: string; sw_option?: string; accessory?: string
  address?: string; phone?: string; department?: string
  sw_versions?: SwVer[]; test_note?: string; inspector_name?: string; report_method?: '' | 'email' | 'fax'
}
export type Installation = {
  id: string; serial_number: string; install_date: string | null; hospital_name: string | null
  distributor_name: string | null; location: string | null; country: string | null
  writer: string | null; warranty_start: string | null; warranty_end: string | null
  test_result: string | null; note: string | null; form: InstallForm; cert_files: CertFile[]
  created_at: string; created_by: string | null; updated_at: string | null; updated_by: string | null
}

// ------------------------------------------------------------------
// 보증 기간
// ------------------------------------------------------------------
const toISO = (d: Date) => d.toISOString().slice(0, 10)
export const defaultWarrantyEnd = (start: string) => {
  const d = new Date(start + 'T00:00:00Z')
  if (isNaN(d.getTime())) return ''
  d.setUTCFullYear(d.getUTCFullYear() + WARRANTY_YEARS); d.setUTCDate(d.getUTCDate() - 1)
  return toISO(d)
}
export type WarrantyBasis = 'install' | 'shipment' | 'serial' | 'manufacture'
export type WarrantyInfo = { start: string; end: string; basis: WarrantyBasis; active: boolean } | null

// 시리얼 번호로 제조 연월 추정 (출하 직전 시리얼 라벨 작업 → 시리얼 기준을 출고 기준으로 사용)
//   형식: 모델 + 연도 + (A, 의미 없음) + 공장(1=본사, 2=외부 위탁) + 월 + 순번
//   예: HFT700ZA1K0162 / MTV1KZA1K0162 → Z=2026, A, 1=본사, K=11월, 0162
//   연도: R=2018, S=2019, T=2020 … Z=2026 (앞쪽도 순서대로: Q=2017, P=2016 …), 월: A=1월 … L=12월
export function serialMonth(sn?: string | null): string {
  const m = String(sn || '').toUpperCase().match(/([A-Z])[A-Z][12]([A-L])\d+$/)
  if (!m) return ''
  const y = 2018 + m[1].charCodeAt(0) - 'R'.charCodeAt(0)
  const mo = m[2].charCodeAt(0) - 'A'.charCodeAt(0) + 1
  return `${y}-${String(mo).padStart(2, '0')}-01`
}
export function warrantyOf(eq: { serial_number?: string | null; shipment_date?: string | null; manufacture_date?: string | null } | null | undefined, inst?: Installation | null, onDate?: string): WarrantyInfo {
  const ref = onDate || toISO(new Date())
  let start = '', end = '', basis: WarrantyBasis = 'install'
  if (inst?.install_date) { start = inst.warranty_start || inst.install_date; end = inst.warranty_end || defaultWarrantyEnd(start) }
  else if (eq?.shipment_date) { start = eq.shipment_date; basis = 'shipment' }
  else if (serialMonth(eq?.serial_number)) { start = serialMonth(eq?.serial_number); basis = 'serial' }
  else if (eq?.manufacture_date) { start = eq.manufacture_date; basis = 'manufacture' }
  else return null
  if (!end) end = defaultWarrantyEnd(start)
  return { start, end, basis, active: ref <= end }
}
export const BASIS_LABEL = { install: '설치확인서 기준', shipment: '출고일 기준 (설치확인서 미등록)', serial: '시리얼 기준 (출고일·설치확인서 미등록)', manufacture: '제조일 기준 (참고용)' }

export function WarrantyBadge({ w }: { w: WarrantyInfo }) {
  const { t } = useLang()
  if (!w) return <span className="text-slate-400 text-xs">{t('판단 불가')}</span>
  return <span className={`px-2 py-0.5 rounded text-[11px] font-bold border whitespace-nowrap ${w.active ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-500 border-slate-200'}`}>
    {w.active ? t('보증 중') : t('보증 만료')} ~{w.end}
  </span>
}

const fmtSize = (n: number) => n > 1048576 ? `${(n / 1048576).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`

// ------------------------------------------------------------------
// 등록 / 수정
// ------------------------------------------------------------------
export function InstallEditorModal({ initial, defaultSn, dealers, myName, isAdmin, isDealer, myUserId, userNames = {}, onClose, onSaved }: {
  initial?: Installation | null; defaultSn?: string; dealers: Record<string, string>; myName?: string
  isAdmin?: boolean; isDealer?: boolean; myUserId?: string | null; userNames?: Record<string, string>
  onClose: () => void; onSaved: () => void
}) {
  const { t } = useLang()
  const today = toISO(new Date())
  const f0 = initial?.form || {}
  const [form, setForm] = useState({
    serial_number: initial?.serial_number || (defaultSn || '').toUpperCase(),
    distributor_name: initial?.distributor_name || '', install_date: initial?.install_date || today,
    writer: initial?.writer || (initial ? '' : myName || ''),
    warranty_start: initial?.warranty_start || '', warranty_end: initial?.warranty_end || '',
    hospital_name: initial?.hospital_name || '', location: initial?.location || '', country: initial?.country || '',
    test_result: initial?.test_result || '', note: initial?.note || '',
  })
  const [extra, setExtra] = useState<InstallForm>({
    product_name: f0.product_name || '', hw_option: f0.hw_option || '', sw_option: f0.sw_option || '', accessory: f0.accessory || '',
    phone: f0.phone || '', department: f0.department || '', test_note: f0.test_note || '',
    inspector_name: f0.inspector_name || '', report_method: f0.report_method || '',
    sw_versions: [0, 1, 2].map(i => f0.sw_versions?.[i] || { name: '', version: '' }),
  })
  const [files, setFiles] = useState<CertFile[]>(initial?.cert_files || [])
  const [newFiles, setNewFiles] = useState<File[]>([])
  const [removed, setRemoved] = useState<string[]>([])
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [eq, setEq] = useState<any | null | undefined>(undefined)   // undefined: 확인 전, null: 장비 목록에 없음
  const [existing, setExisting] = useState<{ install_date: string | null; hospital_name: string | null }[]>([])
  const [newModel, setNewModel] = useState('')
  const [warrantyTouched, setWarrantyTouched] = useState(!!initial)
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)

  const setF = (p: Partial<typeof form>) => { setForm(prev => ({ ...prev, ...p })); setDirty(true) }
  const setX = (p: Partial<InstallForm>) => { setExtra(prev => ({ ...prev, ...p })); setDirty(true) }

  // 보증 기간 자동 (설치일 기준 2년) — 직접 고치면 그대로 둠
  const autoStart = form.install_date
  const autoEnd = autoStart ? defaultWarrantyEnd(autoStart) : ''
  const wStart = warrantyTouched ? form.warranty_start : autoStart
  const wEnd = warrantyTouched ? form.warranty_end : autoEnd

  // 시리얼로 장비 정보 불러오기
  const lookup = async (raw: string) => {
    const sn = raw.trim().toUpperCase()
    if (!sn) { setEq(undefined); return }
    const { data } = await supabase.from('equipments').select('serial_number, model_name, dealer_code, shipment_date, manufacture_date').eq('serial_number', sn).maybeSingle()
    setEq(data || null)
    if (!initial) {
      const { data: ex } = await supabase.from('installations').select('install_date, hospital_name').eq('serial_number', sn)
      setExisting(ex || [])
    }
    if (data && !initial) {
      setForm(prev => ({ ...prev, distributor_name: prev.distributor_name || (data.dealer_code ? dealers[data.dealer_code] || '' : '') }))
      setExtra(prev => ({ ...prev, product_name: prev.product_name || data.model_name || '' }))
    }
  }
  useEffect(() => { if (form.serial_number) lookup(form.serial_number) }, [])   // eslint-disable-line react-hooks/exhaustive-deps

  // 첨부된 스캔본 미리보기 주소 (1시간 유효)
  useEffect(() => {
    const paths = files.map(f => f.path)
    if (!paths.length) return
    supabase.storage.from(BUCKET).createSignedUrls(paths, 3600).then(({ data }) => {
      if (data) setUrls(Object.fromEntries(data.filter(x => x.signedUrl).map(x => [x.path as string, x.signedUrl as string])))
    })
  }, [files])

  const close = () => { if (!dirty || confirm(t('저장하지 않은 내용이 있습니다. 닫을까요?'))) onClose() }

  const pickFiles = (list: File[]) => {
    const big = list.filter(f => f.size > MAX_FILE_MB * 1048576)
    if (big.length) alert(`${t('파일 1개당')} ${MAX_FILE_MB}MB ${t('까지 올릴 수 있습니다.')}\n${big.map(f => f.name).join(', ')}`)
    setNewFiles(list.filter(f => f.size <= MAX_FILE_MB * 1048576)); setDirty(true)
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    const sn = form.serial_number.trim().toUpperCase()
    if (!sn) return alert(t('시리얼 번호를 입력해주세요.'))
    if (!form.install_date) return alert(t('설치일을 입력해주세요.'))
    if (wStart && wEnd && wEnd < wStart) return alert(t('보증 만료일이 시작일보다 빠릅니다.'))
    setSaving(true)
    try {
      // 장비 목록에 없는 시리얼이면 먼저 장비로 등록 (모델명 필요)
      let cur = eq
      if (cur === undefined) {
        const { data } = await supabase.from('equipments').select('serial_number').eq('serial_number', sn).maybeSingle()
        cur = data || null
      }
      if (!cur) {
        if (!newModel.trim()) { setSaving(false); return alert(t('장비 목록에 없는 시리얼입니다. 모델명을 입력하면 장비로 함께 등록됩니다.')) }
        const { error } = await supabase.from('equipments').insert([{ serial_number: sn, model_name: newModel.trim(), status: 'Shipped', source: 'install', board_info: '설치확인서 등록 시 추가' }])
        if (error) throw error
      }
      const sw = (extra.sw_versions || []).filter(v => v.name.trim() || v.version.trim())
      const base = {
        serial_number: sn, install_date: form.install_date,
        distributor_name: form.distributor_name.trim() || null, writer: form.writer.trim() || null,
        warranty_start: wStart || null, warranty_end: wEnd || null,
        hospital_name: form.hospital_name.trim() || null, location: form.location.trim() || null, country: form.country.trim() || null,
        test_result: form.test_result || null, note: form.note.trim() || null,
        form: { ...extra, sw_versions: sw },
      }
      let id = initial?.id
      if (!id) {
        const { data, error } = await supabase.from('installations').insert([{ ...base, cert_files: [] }]).select('id').single()
        if (error) throw error
        id = data.id
      }
      const uploaded: CertFile[] = []
      for (const f of newFiles) {
        const ext = (f.name.split('.').pop() || 'bin').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8)
        const path = `${sn}/${id}/${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`
        const { error } = await supabase.storage.from(BUCKET).upload(path, f, { contentType: f.type || undefined })
        if (error) throw new Error(`${f.name}: ${error.message}`)
        uploaded.push({ name: f.name, path, size: f.size, type: f.type })
      }
      if (removed.length) await supabase.storage.from(BUCKET).remove(removed)
      const { error } = await supabase.from('installations').update({ ...base, cert_files: [...files, ...uploaded] }).eq('id', id)
      if (error) throw error
      onSaved()
    } catch (err: any) {
      alert(`${t('저장 실패')}: ${err.message}`)
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    if (!initial || !confirm(t('이 설치확인서를 삭제할까요? 첨부된 스캔본도 함께 삭제됩니다.'))) return
    const paths = (initial.cert_files || []).map(f => f.path)
    const { error } = await supabase.from('installations').delete().eq('id', initial.id)
    if (error) return alert(`${t('삭제 실패')}: ${error.message}`)
    if (paths.length) await supabase.storage.from(BUCKET).remove(paths)
    onSaved()
  }
  const canDelete = !!initial && (isAdmin || (!!myUserId && initial.created_by === myUserId))

  const input = 'w-full border border-slate-300 rounded-lg px-3 py-2 min-w-0'
  const label = 'block font-bold text-slate-700 mb-1 text-xs'
  const sec = 'border border-slate-200 rounded-xl p-4 space-y-3'
  const dealerNames = Array.from(new Set(Object.values(dealers).filter(Boolean))).sort()

  return (
    <div className="fixed inset-0 bg-slate-900/60 flex items-center justify-center p-4 z-[70]">
      <form onSubmit={save} className="bg-white rounded-2xl w-[min(860px,96vw)] max-h-[94vh] overflow-y-auto p-6 space-y-4 text-sm shadow-2xl">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-lg font-black text-slate-800">{initial ? t('🧾 설치확인서 수정') : t('🧾 설치확인서 등록')}</h3>
            <p className="text-[11px] text-slate-400">MSF-751-001 (Rev.02) · {t('국문 설치 확인서 / 영문 Declaration of installation 공통')}</p>
          </div>
          <button type="button" onClick={close} className="text-slate-500 hover:text-slate-900 border border-slate-200 rounded-lg px-3 py-1 text-sm font-bold">{t('닫기')} ✕</button>
        </div>

        {/* 장비 */}
        <div className={sec}>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={label}>* S/N</label>
              <input required value={form.serial_number} onChange={e => { setF({ serial_number: e.target.value.toUpperCase() }); setEq(undefined) }}
                onBlur={e => lookup(e.target.value)} className={`${input} font-mono uppercase`} placeholder="HFT700UA1B0870" disabled={!!initial} />
            </div>
            <div>
              <label className={label}>* {t('제품명')}</label>
              <input value={extra.product_name} onChange={e => setX({ product_name: e.target.value })} className={input} placeholder="HFT700 / Humidifier Nasal Cannula" />
            </div>
          </div>
          {eq && <p className="text-xs text-slate-500">{t('장비 목록')}: <b className="text-slate-700">{eq.model_name}</b> · {t('출고처')} {eq.dealer_code ? `${dealers[eq.dealer_code] || ''} (${eq.dealer_code})` : '-'} · {t('출고일')} {eq.shipment_date || '-'}</p>}
          {!initial && existing.length > 0 && (
            <p className="bg-blue-50 border border-blue-200 rounded-lg p-2.5 text-xs text-blue-800">
              {t('이 시리얼은 이미 설치확인서가 있습니다')}: {existing.map(x => `${x.install_date || '-'} ${x.hospital_name || ''}`).join(' / ')} — {t('재설치(이전 설치)라면 그대로 등록하고, 같은 건이면 목록에서 기존 확인서를 수정하세요.')}
            </p>
          )}
          {eq === null && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs space-y-2">
              <p className="font-bold text-amber-800">{t('장비 목록에 없는 시리얼입니다. 모델명을 입력하면 장비로 함께 등록됩니다.')}</p>
              <input value={newModel} onChange={e => setNewModel(e.target.value)} className={`${input} bg-white`} placeholder={t('모델명 (예: HFT700)')} />
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div><label className={label}>H/W Option</label><input value={extra.hw_option} onChange={e => setX({ hw_option: e.target.value })} className={input} /></div>
            <div><label className={label}>S/W Option</label><input value={extra.sw_option} onChange={e => setX({ sw_option: e.target.value })} className={input} /></div>
            <div><label className={label}>Accessory</label><input value={extra.accessory} onChange={e => setX({ accessory: e.target.value })} className={input} /></div>
          </div>
        </div>

        {/* 설치 / 보증 */}
        <div className={sec}>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className={label}>* {t('설치자 [대리점]')}</label>
              <input list="inst-dealers" value={form.distributor_name} onChange={e => setF({ distributor_name: e.target.value })} className={input} />
              <datalist id="inst-dealers">{dealerNames.map(n => <option key={n} value={n} />)}</datalist>
            </div>
            <div><label className={label}>* {t('설치일')}</label><input required type="date" value={form.install_date} onChange={e => setF({ install_date: e.target.value })} className={input} /></div>
            <div><label className={label}>{t('작성자')}</label><input value={form.writer} onChange={e => setF({ writer: e.target.value })} className={input} /></div>
            <div>
              <label className={label}>* {t('보증 시작 일자')}</label>
              <input type="date" value={wStart} onChange={e => { setWarrantyTouched(true); setF({ warranty_start: e.target.value, warranty_end: warrantyTouched ? form.warranty_end : (e.target.value ? defaultWarrantyEnd(e.target.value) : '') }) }} className={input} />
            </div>
            <div>
              <label className={label}>* {t('보증 만료 일자')}</label>
              <input type="date" value={wEnd} onChange={e => { setWarrantyTouched(true); setF({ warranty_start: wStart, warranty_end: e.target.value }) }} className={input} />
            </div>
            <div className="flex items-end">
              {warrantyTouched
                ? <button type="button" onClick={() => { setWarrantyTouched(false); setF({ warranty_start: '', warranty_end: '' }) }} className="text-xs text-blue-600 font-bold underline">{t('설치일 기준 2년으로 되돌리기')}</button>
                : <p className="text-[11px] text-slate-400">{t('설치일 기준 2년으로 자동 계산 (연장 보증이면 직접 수정)')}</p>}
            </div>
          </div>
        </div>

        {/* 병원 정보 */}
        <div className={sec}>
          <p className="font-black text-slate-700 text-xs">* {t('병원 정보')}</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label className={label}>{t('병원명')}</label>{isDealer
              ? <input value={form.hospital_name} onChange={e => setF({ hospital_name: e.target.value })} className={input} />
              : <HospitalPicker value={{ id: null, name: form.hospital_name }} dealers={dealers} onChange={v => setF({ hospital_name: v.name })} className={input} />}</div>
            <div><label className={label}>{t('설치 부서')}</label><input value={extra.department} onChange={e => setX({ department: e.target.value })} className={input} /></div>
            <div className="sm:col-span-2"><label className={label}>{t('주소')}</label><input value={form.location} onChange={e => setF({ location: e.target.value })} className={input} /></div>
            <div><label className={label}>{t('전화번호')}</label><input value={extra.phone} onChange={e => setX({ phone: e.target.value })} className={input} /></div>
            <div><label className={label}>{t('국가')}</label><input value={form.country} onChange={e => setF({ country: e.target.value })} className={input} placeholder={t('예: 대한민국, Malaysia')} /></div>
          </div>
        </div>

        {/* 설치 S/W 버전 + 동작 테스트 */}
        <div className={sec}>
          <p className="font-black text-slate-700 text-xs">{t('설치 S/W Version')} <span className="font-normal text-slate-400">{t('(설치 후 확인한 S/W 버전)')}</span></p>
          {(extra.sw_versions || []).map((v, i) => (
            <div key={i} className="grid grid-cols-2 gap-2">
              <input value={v.name} onChange={e => setX({ sw_versions: extra.sw_versions!.map((x, j) => j === i ? { ...x, name: e.target.value } : x) })} className={input} placeholder={i === 0 ? 'Main' : i === 1 ? 'Pneumatic' : 'S/W'} />
              <input value={v.version} onChange={e => setX({ sw_versions: extra.sw_versions!.map((x, j) => j === i ? { ...x, version: e.target.value } : x) })} className={`${input} font-mono`} placeholder="1.05.00R20" />
            </div>
          ))}
          <div className="flex items-center gap-4 flex-wrap pt-1">
            <span className="font-bold text-slate-700 text-xs">{t('동작 테스트 결과')}</span>
            <label className="flex items-center gap-1"><input type="radio" checked={form.test_result === 'PASS'} onChange={() => setF({ test_result: 'PASS' })} /> PASS</label>
            <label className="flex items-center gap-1"><input type="radio" checked={form.test_result === 'ELSE'} onChange={() => setF({ test_result: 'ELSE' })} /> Else</label>
            <label className="flex items-center gap-1 text-slate-400"><input type="radio" checked={!form.test_result} onChange={() => setF({ test_result: '' })} /> {t('미기재')}</label>
            {form.test_result === 'ELSE' && <input value={extra.test_note} onChange={e => setX({ test_note: e.target.value })} className={`${input} flex-1`} placeholder={t('내용')} />}
          </div>
        </div>

        {/* 비고 / 전달 / 서명 */}
        <div className={sec}>
          <div><label className={label}>{t('비고')}</label><textarea rows={2} value={form.note} onChange={e => setF({ note: e.target.value })} className={`${input} resize-y`} /></div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={label}>{t('전달 방법')}</label>
              <div className="flex gap-4 py-2">
                {(['email', 'fax'] as const).map(m => (
                  <label key={m} className="flex items-center gap-1"><input type="checkbox" checked={extra.report_method === m} onChange={() => setX({ report_method: extra.report_method === m ? '' : m })} /> {m === 'email' ? 'E-MAIL' : 'Fax'}</label>
                ))}
              </div>
            </div>
            <div><label className={label}>{t('검수자 서명 [병원]')}</label><input value={extra.inspector_name} onChange={e => setX({ inspector_name: e.target.value })} className={input} placeholder={t('서명한 병원 담당자 이름')} /></div>
          </div>
        </div>

        {/* 스캔본 */}
        <div className="space-y-2">
          <label className="block font-bold text-slate-700">{t('설치확인서 스캔본 (서명된 PDF · 사진)')}</label>
          {files.length > 0 && (
            <ul className="space-y-1">
              {files.map(f => (
                <li key={f.path} className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs">
                  {urls[f.path] ? <a href={urls[f.path]} target="_blank" rel="noreferrer" className="flex-1 truncate text-blue-700 hover:underline">📄 {f.name}</a> : <span className="flex-1 truncate">📄 {f.name}</span>}
                  <span className="text-slate-400">{fmtSize(f.size)}</span>
                  <button type="button" onClick={() => { setFiles(files.filter(x => x.path !== f.path)); setRemoved([...removed, f.path]); setDirty(true) }} className="text-rose-600 font-bold">{t('삭제')}</button>
                </li>
              ))}
            </ul>
          )}
          <input type="file" multiple accept=".pdf,image/*" onChange={e => pickFiles(Array.from(e.target.files || []))}
            className="w-full text-xs border-2 border-dashed border-slate-200 rounded-xl p-2" />
          {newFiles.length > 0 && <p className="text-xs text-blue-600">{t('추가할 파일')}: {newFiles.map(f => f.name).join(', ')}</p>}
          <p className="text-[11px] text-slate-400">{t('파일 1개당')} {MAX_FILE_MB}MB {t('까지 올릴 수 있습니다.')}</p>
        </div>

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
// 목록 탭
// ------------------------------------------------------------------
export function InstallationsTab({ dealers, myName, isAdmin, myUserId, userNames = {}, onOpenSerial, reloadKey = 0, onChanged }: {
  dealers: Record<string, string>; myName?: string; isAdmin?: boolean; myUserId?: string | null; userNames?: Record<string, string>
  onOpenSerial?: (sn: string) => void; reloadKey?: number; onChanged?: () => void
}) {
  const { t } = useLang()
  const [rows, setRows] = useState<Installation[]>([])
  const [models, setModels] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<'all' | 'active' | 'expired' | 'nofile'>('all')
  const [editor, setEditor] = useState<{ initial?: Installation | null } | null>(null)

  const load = async () => {
    setLoading(true)
    const { data, error } = await supabase.from('installations').select('*').order('install_date', { ascending: false, nullsFirst: false }).limit(2000)
    if (error) alert(`${t('불러오기 실패')}: ${error.message}`)
    const list = (data || []) as Installation[]
    setRows(list)
    const sns = Array.from(new Set(list.map(r => r.serial_number).filter(Boolean)))
    const m: Record<string, string> = {}
    for (let i = 0; i < sns.length; i += 200) {
      const { data: eqs } = await supabase.from('equipments').select('serial_number, model_name').in('serial_number', sns.slice(i, i + 200))
      for (const e of eqs || []) m[e.serial_number] = e.model_name
    }
    setModels(m)
    setLoading(false)
  }
  useEffect(() => { load() }, [reloadKey])   // eslint-disable-line react-hooks/exhaustive-deps

  const today = toISO(new Date())
  const list = useMemo(() => {
    const k = q.trim().toLowerCase()
    return rows.filter(r => {
      const end = r.warranty_end || (r.install_date ? defaultWarrantyEnd(r.warranty_start || r.install_date) : '')
      if (filter === 'active' && !(end && today <= end)) return false
      if (filter === 'expired' && !(end && today > end)) return false
      if (filter === 'nofile' && (r.cert_files || []).length > 0) return false
      return !k || [r.serial_number, r.hospital_name, r.distributor_name, models[r.serial_number], r.country].some(x => (x || '').toLowerCase().includes(k))
    })
  }, [rows, q, filter, models, today])

  return (
    <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 space-y-4">
      <div className="flex items-center gap-3 flex-wrap">
        <h3 className="text-xl font-black text-slate-800">{t('🧾 설치확인서')}</h3>
        <span className="text-sm bg-slate-100 px-3 py-1 rounded-lg font-bold">{t('총')} {list.length}{t('건')}</span>
        <div className="ml-auto flex gap-2 flex-wrap">
          <select value={filter} onChange={e => setFilter(e.target.value as any)} className="border rounded-lg px-2 py-2 text-sm font-bold">
            <option value="all">{t('전체')}</option><option value="active">{t('보증 중')}</option><option value="expired">{t('보증 만료')}</option><option value="nofile">{t('스캔본 없음')}</option>
          </select>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder={t('S/N, 병원, 대리점으로 검색')} className="border rounded-lg px-3 py-2 text-sm w-64" />
          <button onClick={() => setEditor({})} className="bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold px-4 py-2 rounded-lg">{t('+ 설치확인서 등록')}</button>
        </div>
      </div>
      <p className="text-xs text-slate-500">{t('보증 기간은 설치확인서의 설치일 기준 2년입니다. 설치확인서가 없으면 출고일 기준으로 판단합니다.')}</p>
      <div className="overflow-x-auto border border-slate-200 rounded-xl">
        <table className="w-full text-left text-sm whitespace-nowrap">
          <thead className="bg-slate-100 text-slate-700">
            <tr><th className="p-3">S/N</th><th className="p-3">{t('모델')}</th><th className="p-3">{t('병원명')}</th><th className="p-3">{t('설치자 [대리점]')}</th><th className="p-3">{t('국가')}</th><th className="p-3">{t('설치일')}</th><th className="p-3">{t('보증')}</th><th className="p-3">{t('동작 테스트')}</th><th className="p-3">{t('스캔본')}</th><th className="p-3">{t('등록자')}</th></tr>
          </thead>
          <tbody>
            {loading && <tr><td colSpan={10} className="p-6 text-center text-slate-400">{t('불러오는 중...')}</td></tr>}
            {!loading && list.length === 0 && <tr><td colSpan={10} className="p-6 text-center text-slate-400">{t('등록된 설치확인서가 없습니다.')}</td></tr>}
            {list.map(r => (
              <tr key={r.id} onClick={() => setEditor({ initial: r })} className="border-t border-slate-100 hover:bg-blue-50 cursor-pointer">
                <td className="p-3 font-mono font-bold">
                  {onOpenSerial ? <button type="button" onClick={e => { e.stopPropagation(); onOpenSerial(r.serial_number) }} className="text-blue-700 hover:underline" title={t('워런티 조회로 이동')}>{r.serial_number}</button> : r.serial_number}
                </td>
                <td className="p-3">{models[r.serial_number] || r.form?.product_name || '-'}</td>
                <td className="p-3 max-w-[220px] truncate">{r.hospital_name || '-'}</td>
                <td className="p-3 max-w-[180px] truncate">{r.distributor_name || '-'}</td>
                <td className="p-3">{r.country || '-'}</td>
                <td className="p-3 font-mono">{r.install_date || '-'}</td>
                <td className="p-3"><WarrantyBadge w={warrantyOf(null, r)} /></td>
                <td className="p-3">{r.test_result === 'PASS' ? <span className="text-emerald-700 font-bold">PASS</span> : r.test_result === 'ELSE' ? <span className="text-amber-700 font-bold">Else</span> : '-'}</td>
                <td className="p-3">{(r.cert_files || []).length ? `📎 ${r.cert_files.length}` : <span className="text-rose-500 text-xs font-bold">{t('없음')}</span>}</td>
                <td className="p-3 text-slate-500">{userNames[r.created_by || ''] || '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editor && (
        <InstallEditorModal initial={editor.initial} dealers={dealers} myName={myName} isAdmin={isAdmin} myUserId={myUserId} userNames={userNames}
          onClose={() => setEditor(null)} onSaved={() => { setEditor(null); load(); onChanged?.() }} />
      )}
    </div>
  )
}
