'use client'

// 🏥 병원 선택: 이름·별칭 일부를 치면 목록에서 고름. 없으면 새 병원으로 등록 (비슷한 이름이 있으면 먼저 확인)
import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { fetchAll } from '../lib/fetchAll'
import { useLang } from '../lib/i18n'
import { hospKey, isHospitalDealer, isSimilar, matchRank, UNKNOWN_HOSPITAL, type Hospital } from '../lib/hospitals'

type Option = { key: string; name: string; area: string | null; aliases: string[]; hospital: Hospital | null; dealerCode: string | null; country: string }

// 목록은 화면마다 다시 읽지 않도록 잠깐 보관 (등록·수정하면 비움)
let cache: { at: number; p: Promise<Hospital[]> } | null = null
export const clearHospitalCache = () => { cache = null }
export function loadHospitals(): Promise<Hospital[]> {
  if (cache && Date.now() - cache.at < 60_000) return cache.p
  const p = fetchAll<Hospital>((f, to) => supabase.from('hospitals').select(COLS).order('name').order('id').range(f, to))
  cache = { at: Date.now(), p }
  p.catch(() => { cache = null })
  return p
}

const COLS = 'id, name, area, country_code, dealer_code, aliases, is_active'
// 거래처에만 있는 병원 → 병원 목록에 연결 (이미 있으면 그대로)
export async function ensureDealerHospital(code: string, name: string, country?: string): Promise<Hospital> {
  const find = () => supabase.from('hospitals').select(COLS).eq('dealer_code', code).maybeSingle()
  const { data } = await find()
  if (data) return data as Hospital
  const ins = await supabase.from('hospitals').insert({ name, dealer_code: code, country_code: country || 'KOR' }).select(COLS).single()
  clearHospitalCache()
  if (!ins.error) return ins.data as Hospital
  const again = await find()   // 동시에 다른 사람이 먼저 등록한 경우
  if (again.data) return again.data as Hospital
  throw new Error(ins.error.message)
}

export type HospitalValue = { id: string | null; name: string }

export function HospitalPicker({ value, onChange, dealers, countryCode, allowUnknown, className = '', placeholder }: {
  value: HospitalValue
  onChange: (v: HospitalValue, h: Hospital | null) => void
  dealers: Record<string, string>
  countryCode?: string
  allowUnknown?: boolean
  className?: string; placeholder?: string
}) {
  const { t } = useLang()
  const [hospitals, setHospitals] = useState<Hospital[]>([])
  const [text, setText] = useState(value.name)
  const [shown, setShown] = useState(value.name)
  const [open, setOpen] = useState(false)
  const [hi, setHi] = useState(0)
  const [busy, setBusy] = useState(false)
  const [adding, setAdding] = useState<{ name: string; area: string } | null>(null)
  if (shown !== value.name) { setShown(value.name); setText(value.name) }   // 바깥에서 값이 바뀌면 입력칸도 맞춤

  useEffect(() => {
    let alive = true
    loadHospitals().then(h => { if (alive) setHospitals(h) }).catch(() => { /* 아래 검색에서 거래처만 표시 */ })
    return () => { alive = false }
  }, [])

  const options = useMemo<Option[]>(() => {
    const linked = new Set(hospitals.map(h => h.dealer_code).filter(Boolean))
    return [
      ...hospitals.filter(h => h.is_active).map(h => ({ key: h.id, name: h.name, area: h.area, aliases: h.aliases || [], hospital: h, dealerCode: h.dealer_code, country: h.country_code })),
      ...Object.entries(dealers).filter(([c, n]) => !linked.has(c) && isHospitalDealer(c, n || ''))
        .map(([c, n]) => ({ key: c, name: n, area: null, aliases: [], hospital: null, dealerCode: c, country: '' })),
    ]
  }, [hospitals, dealers])

  const list = useMemo(() => {
    const q = text === value.name && value.id ? '' : text
    return options.map(o => ({ o, r: matchRank(q, [o.name, ...o.aliases, o.dealerCode || '']) }))
      .filter(x => x.r >= 0)
      .sort((a, b) => a.r - b.r || Number(!a.o.hospital) - Number(!b.o.hospital) || a.o.name.length - b.o.name.length || a.o.name.localeCompare(b.o.name))
      .slice(0, 12).map(x => x.o)
  }, [options, text, value.name, value.id])

  const typed = text.trim()
  const canAdd = !!typed && (typed !== value.name || !value.id) && typed !== UNKNOWN_HOSPITAL && !options.some(o => hospKey(o.name) === hospKey(typed))
  const similar = useMemo(() => adding ? options.filter(o => [o.name, ...o.aliases].some(n => isSimilar(n, adding.name))).slice(0, 6) : [], [adding, options])

  const done = (h: Hospital) => { onChange({ id: h.id, name: h.name }, h); setText(h.name); setOpen(false); setAdding(null) }

  const pick = async (o: Option) => {
    if (o.hospital) return done(o.hospital)
    // 거래처에만 있는 병원 → 병원 목록에 연결하고 선택
    setBusy(true)
    try {
      const h = await ensureDealerHospital(o.dealerCode!, o.name, countryCode)
      setHospitals(x => x.some(y => y.id === h.id) ? x : [...x, h])
      done(h)
    } catch (e: any) { alert(`${t('병원 등록 실패')}: ${e.message}`) }
    setBusy(false)
  }

  const add = async () => {
    if (!adding?.name.trim() || busy) return
    if (similar.length && !adding.area.trim()) return alert(t('비슷한 이름의 병원이 있습니다. 다른 병원이면 구분할 수 있게 지역을 입력해 주세요.'))
    setBusy(true)
    const { data, error } = await supabase.from('hospitals').insert({ name: adding.name.trim().replace(/\s+/g, ' '), area: adding.area.trim() || null, country_code: countryCode || 'KOR' })
      .select(COLS).single()
    setBusy(false)
    if (error) return alert(`${t('병원 등록 실패')}: ${error.message}`)
    clearHospitalCache()
    setHospitals(x => [...x, data as Hospital])
    done(data as Hospital)
  }

  const row = (o: Option, active: boolean, onPick: () => void, i?: number) => (
    <li key={o.key} onMouseDown={e => { e.preventDefault(); onPick() }} onMouseEnter={i === undefined ? undefined : () => setHi(i)}
      className={`px-3 py-2 cursor-pointer flex justify-between items-center gap-2 ${active ? 'bg-blue-50 text-blue-800' : 'text-slate-700 hover:bg-slate-50'}`}>
      <span className="font-bold truncate">{o.name}{o.area ? <span className="ml-1.5 text-xs font-normal text-slate-500">{o.area}</span> : null}</span>
      <span className="text-[11px] text-slate-400 shrink-0">{o.dealerCode ? `${t('거래처')} ${o.dealerCode}` : t('등록 병원')}</span>
    </li>
  )

  return (
    <div className="relative">
      <input value={text} disabled={busy} autoComplete="off" placeholder={placeholder || t('병원명 일부를 입력해 검색')} className={className}
        onChange={e => { setText(e.target.value); setOpen(true); setHi(0); setAdding(null); if (!e.target.value) onChange({ id: null, name: '' }, null) }}
        onFocus={e => { setOpen(true); e.target.select() }}
        onBlur={() => setTimeout(() => { setOpen(false); setText(v => v.trim() ? value.name : v) }, 150)}
        onKeyDown={e => {
          if (e.key === 'Enter') { e.preventDefault(); if (open && list[hi]) pick(list[hi]); else if (canAdd) setAdding({ name: typed, area: '' }) }
          else if (e.key === 'ArrowDown') { e.preventDefault(); setHi(h => Math.min(h + 1, list.length - 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => Math.max(h - 1, 0)) }
          else if (e.key === 'Escape') setOpen(false)
        }} />
      {open && !adding && (
        <ul className="absolute z-50 mt-1 w-full min-w-[260px] max-h-72 overflow-y-auto bg-white border border-slate-200 rounded-lg shadow-lg text-sm">
          {list.map((o, i) => row(o, i === hi, () => pick(o), i))}
          {list.length === 0 && <li className="px-3 py-2 text-xs text-slate-400">{t('검색 결과가 없습니다.')}</li>}
          {canAdd && (
            <li onMouseDown={e => { e.preventDefault(); setAdding({ name: typed, area: '' }); setOpen(false) }}
              className="px-3 py-2 cursor-pointer border-t border-slate-100 font-bold text-blue-700 hover:bg-blue-50">➕ &quot;{typed}&quot; {t('새 병원으로 등록')}</li>
          )}
          {allowUnknown && (
            <li onMouseDown={e => { e.preventDefault(); onChange({ id: null, name: UNKNOWN_HOSPITAL }, null); setText(UNKNOWN_HOSPITAL); setOpen(false) }}
              className="px-3 py-2 cursor-pointer border-t border-slate-100 text-slate-500 hover:bg-slate-50">{t('병원 미확인')} <span className="text-xs text-slate-400">{t('어느 병원인지 모를 때')}</span></li>
          )}
        </ul>
      )}
      {adding && (
        <div className="absolute z-50 mt-1 w-full min-w-[300px] bg-white border border-blue-200 rounded-xl shadow-lg p-3 text-xs space-y-2">
          <div className="font-black text-slate-800">{t('새 병원으로 등록')}</div>
          {similar.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-2">
              <div className="font-bold text-amber-900 mb-1">{t('혹시 이 병원인가요? 맞으면 눌러서 선택하세요.')}</div>
              <ul className="bg-white rounded border border-amber-100 text-sm">{similar.map(o => row(o, false, () => pick(o)))}</ul>
            </div>
          )}
          <input value={adding.name} onChange={e => setAdding({ ...adding, name: e.target.value })} className="w-full border border-slate-300 rounded-lg px-2.5 py-2 font-bold" placeholder={t('병원 정식 이름 (부서 제외)')} />
          <input value={adding.area} onChange={e => setAdding({ ...adding, area: e.target.value })} className="w-full border border-slate-300 rounded-lg px-2.5 py-2" placeholder={t('지역 (예: 서울 송파)')}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add() } }} />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setAdding(null)} className="px-3 py-1.5 rounded-lg border border-slate-200 font-bold text-slate-600">{t('취소')}</button>
            <button type="button" onClick={add} disabled={busy} className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-bold disabled:opacity-50">{t('등록하고 선택')}</button>
          </div>
        </div>
      )}
    </div>
  )
}

// 📦 병원 장비 목록: 눌러서 시리얼 선택
type EqRow = { serial_number: string; model_name: string | null; shipment_date: string | null; last_service: string | null; service_count: number; source: 'install' | 'shipment' | 'service' }
export function HospitalEquipments({ hospitalId, selected, onPick }: { hospitalId: string; selected: string; onPick: (sn: string) => void }) {
  const { t } = useLang()
  const [state, setState] = useState<{ id: string; rows: EqRow[]; error?: string } | null>(null)
  const [q, setQ] = useState('')
  useEffect(() => {
    let alive = true
    supabase.rpc('hospital_equipments', { p_hospital: hospitalId }).then(({ data, error }) => { if (alive) setState({ id: hospitalId, rows: (data || []) as EqRow[], error: error?.message }) })
    return () => { alive = false }
  }, [hospitalId])
  if (!state || state.id !== hospitalId) return <p className="text-xs text-slate-400">{t('장비를 찾는 중...')}</p>
  if (state.error) return <p className="text-xs text-rose-600">{t('불러오기 실패')}: {state.error}</p>
  if (!state.rows.length) return <p className="text-xs text-slate-500">{t('이 병원에 연결된 장비가 아직 없습니다. 시리얼을 직접 입력해 주세요. 접수하면 다음부터 여기에 나옵니다.')}</p>
  const SRC = { install: t('설치확인서'), shipment: t('직접 출고'), service: t('서비스 이력') }
  const k = q.trim().toUpperCase()
  const rows = state.rows.filter(r => !k || r.serial_number.includes(k) || (r.model_name || '').toUpperCase().includes(k))
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-bold text-blue-900">{t('이 병원의 장비')} {state.rows.length}{t('대')} — {t('눌러서 선택')}</span>
        {state.rows.length > 8 && <input value={q} onChange={e => setQ(e.target.value)} placeholder={t('시리얼 / 모델 검색')} className="border border-slate-200 rounded-lg px-2 py-1 w-40" />}
      </div>
      <div className="max-h-52 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-2">
        {rows.map(r => (
          <button type="button" key={r.serial_number} onClick={() => onPick(r.serial_number)}
            className={`text-left rounded-lg border-2 px-3 py-2 transition ${selected === r.serial_number ? 'border-blue-600 bg-blue-50' : 'border-slate-200 bg-white hover:border-blue-300'}`}>
            <div className="font-mono font-bold text-sm text-slate-800">{r.serial_number}</div>
            <div className="text-[11px] text-slate-500">{r.model_name || '-'} · {SRC[r.source]}{r.last_service ? ` · ${t('최근 서비스')} ${r.last_service} (${r.service_count}${t('건')})` : ''}</div>
          </button>
        ))}
      </div>
    </div>
  )
}
