'use client'

// 🏢 거래처 관리
//  - 거래처 코드 / 거래처명 / 국내·해외 / 국가 / 대리점 등급(독점·비독점·파트너) / 주소 / 메모 / 사용 여부
//  - 거래처마다 담당자 여러 명 (이름, 직책, 연락처, 이메일) — 대표 담당자 1명 지정
//  - 본사 계정은 등록·수정 가능, 삭제는 관리자만 (거래 중지는 '사용 안 함'으로 처리 권장)

import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { fetchAll } from '../lib/fetchAll'
import { useLang } from '../lib/i18n'
import { searchCountries, countryLabel } from '../lib/countries'

export type DealerGrade = 'branch' | 'exclusive' | 'non_exclusive' | 'partner'
export type Dealer = {
  code: string; name: string; country: string | null; is_active: boolean
  region: 'domestic' | 'overseas' | null; grade: DealerGrade | null
  address: string | null; note: string | null; updated_at?: string | null
  handled_models?: string[] | null
  price_currency?: string | null
}
export type DealerContact = {
  id?: string; dealer_code: string; name: string; position: string | null
  phone: string | null; email: string | null; is_primary: boolean; note: string | null
}

export const GRADE_LABEL: Record<DealerGrade, string> = { branch: '지사', exclusive: '독점', non_exclusive: '비독점', partner: '파트너' }
const GRADE_CLS: Record<DealerGrade, string> = {
  branch: 'bg-rose-50 text-rose-700 border-rose-200',
  exclusive: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  non_exclusive: 'bg-sky-50 text-sky-700 border-sky-200',
  partner: 'bg-amber-50 text-amber-700 border-amber-200',
}
const REGION_LABEL = { domestic: '국내', overseas: '해외' } as const
export const HQ_CODE = 'HQ'   // 본사 직접 서비스
// 취급 장비 (거래처별 복수 선택)
// 취급 장비 — 앞: 호흡기·HFT, 뒤: 환자감시장치 등 (OMEGA 제품구분 기준)
export const HANDLED_MODELS = ['HFT500', 'HFT700', 'HFT750', 'HFT751', 'MV2000 EVO5', 'MTV1000', 'MV50', 'MH100', 'LF100', 'MNC100', 'MP10', 'MP12', 'MP110P', 'MP800', 'MP1000NT Plus', 'MP1300']

const emptyDealer = (): Dealer => ({ code: '', name: '', country: '', is_active: true, region: 'overseas', grade: null, address: '', note: '', handled_models: [], price_currency: 'USD' })
const emptyContact = (code: string): DealerContact => ({ dealer_code: code, name: '', position: '', phone: '', email: '', is_primary: false, note: '' })

export function GradeBadge({ grade }: { grade: DealerGrade | null }) {
  const { t } = useLang()
  if (!grade) return <span className="text-xs text-slate-400">{t('미지정')}</span>
  return <span className={`px-2.5 py-1 rounded text-xs font-bold border ${GRADE_CLS[grade]}`}>{t(GRADE_LABEL[grade])}</span>
}

// 🌍 국가 입력: 직접 입력하면 아래 목록에서 자동으로 찾아줌 (한글·영문·코드 모두 검색)
export function CountryInput({ value, onChange, className = '' }: { value: string; onChange: (v: string) => void; className?: string }) {
  const { t, lang } = useLang()
  const [open, setOpen] = useState(false)
  const [hi, setHi] = useState(0)
  const list = useMemo(() => searchCountries(value || '', 12), [value])
  const pick = (ko: string) => { onChange(ko); setOpen(false) }
  return (
    <div className="relative">
      <input value={value} placeholder={t('국가 검색 (예: 대한, Eg, 이집)')}
        onChange={e => { onChange(e.target.value); setOpen(true); setHi(0) }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={e => {
          if (!open || list.length === 0) return
          if (e.key === 'ArrowDown') { e.preventDefault(); setHi(h => Math.min(h + 1, list.length - 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => Math.max(h - 1, 0)) }
          else if (e.key === 'Enter') { e.preventDefault(); pick(list[hi].ko) }
          else if (e.key === 'Escape') setOpen(false)
        }}
        className={className} autoComplete="off" />
      {open && list.length > 0 && (
        <ul className="absolute z-50 mt-1 w-full max-h-64 overflow-y-auto bg-white border border-slate-200 rounded-lg shadow-lg text-sm">
          {list.map((c, i) => (
            <li key={c.code} onMouseDown={e => { e.preventDefault(); pick(c.ko) }} onMouseEnter={() => setHi(i)}
              className={`px-3 py-2 cursor-pointer flex justify-between gap-2 ${i === hi ? 'bg-blue-50 text-blue-800' : 'text-slate-700'}`}>
              <span className="font-bold">{lang === 'ko' ? c.ko : c.en}</span>
              <span className="text-xs text-slate-400 truncate">{lang === 'ko' ? c.en : c.ko} · {c.code}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// 🏢 대리점 선택: 코드나 이름 일부를 치면 아래에서 찾아 고름 (값은 거래처 코드)
export function DealerPicker({ dealers, value, onChange, className = '', placeholder }: {
  dealers: Record<string, string>; value: string; onChange: (code: string) => void; className?: string; placeholder?: string
}) {
  const { t } = useLang()
  const label = (c: string) => c ? `${dealers[c] || ''} (${c})` : ''
  const [text, setText] = useState(label(value))
  const [open, setOpen] = useState(false)
  const [hi, setHi] = useState(0)
  useEffect(() => { setText(label(value)) }, [value, dealers])   // eslint-disable-line react-hooks/exhaustive-deps
  const list = useMemo(() => {
    const k = text.trim().toLowerCase()
    // 본사(HQ)는 항상 맨 위에 고정
    const all = Object.entries(dealers).sort((a, b) => (a[0] === HQ_CODE ? -1 : b[0] === HQ_CODE ? 1 : 0))
    if (!k || k === label(value).toLowerCase()) return all.slice(0, 15)
    const starts: [string, string][] = [], incl: [string, string][] = []
    for (const e of all) {
      const [c, n] = [e[0].toLowerCase(), (e[1] || '').toLowerCase()]
      if (c.startsWith(k) || n.startsWith(k)) starts.push(e)
      else if (c.includes(k) || n.includes(k)) incl.push(e)
    }
    const hq = all.filter(e => e[0] === HQ_CODE && !starts.includes(e) && !incl.includes(e))
    return [...hq, ...starts, ...incl].slice(0, 15)
  }, [text, dealers, value])   // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (c: string) => { onChange(c); setText(label(c)); setOpen(false) }
  return (
    <div className="relative">
      <input value={text} placeholder={placeholder || t('대리점명 또는 코드 검색')}
        onChange={e => { setText(e.target.value); setOpen(true); setHi(0); if (!e.target.value) onChange('') }}
        onFocus={e => { setOpen(true); e.target.select() }}
        onBlur={() => setTimeout(() => { setOpen(false); setText(label(value)) }, 150)}
        onKeyDown={e => {
          if (!open || list.length === 0) return
          if (e.key === 'ArrowDown') { e.preventDefault(); setHi(h => Math.min(h + 1, list.length - 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => Math.max(h - 1, 0)) }
          else if (e.key === 'Enter') { e.preventDefault(); pick(list[hi][0]) }
          else if (e.key === 'Escape') setOpen(false)
        }}
        className={className} autoComplete="off" />
      {open && list.length > 0 && (
        <ul className="absolute z-50 mt-1 w-full max-h-64 overflow-y-auto bg-white border border-slate-200 rounded-lg shadow-lg text-sm">
          {list.map(([c, n], i) => (
            <li key={c} onMouseDown={e => { e.preventDefault(); pick(c) }} onMouseEnter={() => setHi(i)}
              className={`px-3 py-2 cursor-pointer flex justify-between gap-2 ${i === hi ? 'bg-blue-50 text-blue-800' : 'text-slate-700'}`}>
              <span className={`font-bold truncate ${c === HQ_CODE ? 'text-blue-700' : ''}`}>{c === HQ_CODE ? '🏢 ' : ''}{n}</span>
              <span className="text-xs text-slate-400 font-mono shrink-0">{c}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function DealersTab({ isAdmin, onChanged }: { isAdmin?: boolean; onChanged?: () => void }) {
  const { t, lang } = useLang()
  const [rows, setRows] = useState<Dealer[]>([])
  const [contacts, setContacts] = useState<DealerContact[]>([])
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState('')
  const [region, setRegion] = useState<'all' | 'domestic' | 'overseas'>('all')
  const [grade, setGrade] = useState<'all' | DealerGrade | 'none'>('all')
  const [showInactive, setShowInactive] = useState(false)
  const [model, setModel] = useState('all')
  const [editor, setEditor] = useState<{ dealer: Dealer; isNew: boolean } | null>(null)

  const load = async () => {
    setLoading(true)
    // Supabase는 한 번에 1,000건까지만 주므로 fetchAll 로 끝까지 가져옴 (거래처 1,600곳 이상)
    try {
      const [d, c] = await Promise.all([
        fetchAll((f, to) => supabase.from('dealers').select('*').order('code').range(f, to)),
        fetchAll((f, to) => supabase.from('dealer_contacts').select('*').order('is_primary', { ascending: false }).order('name').range(f, to)),
      ])
      setRows(d as Dealer[])
      setContacts(c as DealerContact[])
    } catch (err: any) {
      alert(`${t('불러오기 실패')}: ${err.message}`)
    }
    setLoading(false)
  }
  useEffect(() => { load() }, [])   // eslint-disable-line react-hooks/exhaustive-deps

  const byDealer = useMemo(() => {
    const m: Record<string, DealerContact[]> = {}
    for (const c of contacts) (m[c.dealer_code] ||= []).push(c)
    return m
  }, [contacts])

  const list = useMemo(() => {
    const k = q.trim().toLowerCase()
    return [...rows].sort((a, b) => (a.code === HQ_CODE ? -1 : b.code === HQ_CODE ? 1 : 0)).filter(r => {
      if (!showInactive && !r.is_active) return false
      if (region !== 'all' && r.region !== region) return false
      if (grade === 'none' && r.grade) return false
      if (grade !== 'all' && grade !== 'none' && r.grade !== grade) return false
      if (model !== 'all' && !(r.handled_models || []).includes(model)) return false
      if (!k) return true
      const cs = byDealer[r.code] || []
      return [r.code, r.name, r.country, countryLabel(r.country, 'en'), r.address, r.note, ...cs.flatMap(c => [c.name, c.email, c.phone])]
        .some(v => String(v || '').toLowerCase().includes(k))
    })
  }, [rows, q, region, grade, model, showInactive, byDealer])

  const count = (f: (r: Dealer) => boolean) => rows.filter(r => (showInactive || r.is_active) && f(r)).length
  const chip = (on: boolean) => `px-3 py-1.5 rounded-lg border transition ${on ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`

  return (
    <div className="space-y-4 animate-fade-in">
      <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200">
        <div className="flex flex-wrap justify-between items-center gap-3 mb-5">
          <div className="flex items-center gap-3">
            <h3 className="text-xl font-black text-slate-800">{t('거래처 목록')}</h3>
            <span className="text-sm bg-blue-50 text-blue-700 px-4 py-1.5 rounded-lg font-bold border border-blue-100">{t('총')} {list.length}{t('건')}</span>
          </div>
          <button onClick={() => setEditor({ dealer: emptyDealer(), isNew: true })} className="bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold px-5 py-2.5 rounded-lg shadow-sm">
            {t('➕ 거래처 등록')}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 mb-2 text-xs font-bold">
          <span className="text-slate-500 mr-1">{t('구분')}:</span>
          {(['all', 'domestic', 'overseas'] as const).map(k => (
            <button key={k} onClick={() => setRegion(k)} className={chip(region === k)}>
              {k === 'all' ? t('전체') : t(REGION_LABEL[k])} <span className="opacity-70">{k === 'all' ? count(() => true) : count(r => r.region === k)}</span>
            </button>
          ))}
          <span className="text-slate-500 ml-4 mr-1">{t('대리점 등급')}:</span>
          {(['all', 'branch', 'exclusive', 'non_exclusive', 'partner', 'none'] as const).map(k => (
            <button key={k} onClick={() => setGrade(k)} className={chip(grade === k)}>
              {k === 'all' ? t('전체') : k === 'none' ? t('미지정') : t(GRADE_LABEL[k])}{' '}
              <span className="opacity-70">{k === 'all' ? count(() => true) : k === 'none' ? count(r => !r.grade) : count(r => r.grade === k)}</span>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-3 mb-4 text-xs font-bold">
          <input value={q} onChange={e => setQ(e.target.value)} placeholder={t('🔎 코드 / 거래처명 / 국가 / 담당자 / 이메일 검색')}
            className="border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-normal w-80 focus:border-blue-400 outline-none" />
          <span className="text-slate-500">{t('취급 장비')}:</span>
          <select value={model} onChange={e => setModel(e.target.value)} className="border border-slate-200 rounded-lg px-2 py-1.5 text-xs">
            <option value="all">{t('전체')}</option>
            {HANDLED_MODELS.map(m => <option key={m} value={m}>{m}</option>)}
          </select>
          <label className="flex items-center gap-1.5 text-slate-600 cursor-pointer">
            <input type="checkbox" checked={showInactive} onChange={e => setShowInactive(e.target.checked)} /> {t('사용 안 함 거래처도 보기')}
          </label>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-xl max-h-[calc(100vh-320px)] min-h-[400px] overflow-y-auto">
          <table className="w-full text-left text-sm whitespace-nowrap">
            <thead className="sticky top-0 bg-slate-100 text-slate-700 shadow-sm z-10">
              <tr>
                <th className="p-3">{t('거래처 코드')}</th><th className="p-3">{t('거래처명')}</th><th className="p-3">{t('구분')}</th>
                <th className="p-3">{t('국가')}</th><th className="p-3">{t('대리점 등급')}</th><th className="p-3">{t('취급 장비')}</th><th className="p-3">{t('대표 담당자')}</th>
                <th className="p-3">{t('연락처')}</th><th className="p-3">{t('이메일')}</th><th className="p-3">{t('담당자 수')}</th><th className="p-3">{t('상태')}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={11} className="p-8 text-center text-slate-400">{t('불러오는 중...')}</td></tr>
              ) : list.length === 0 ? (
                <tr><td colSpan={11} className="p-8 text-center text-slate-400">{t('데이터가 없습니다.')}</td></tr>
              ) : list.map(r => {
                const cs = byDealer[r.code] || []
                const main = cs.find(c => c.is_primary) || cs[0]
                return (
                  <tr key={r.code} onClick={() => setEditor({ dealer: { ...r }, isNew: false })} className={`border-b border-slate-100 hover:bg-blue-50 cursor-pointer transition ${r.is_active ? '' : 'opacity-50'}`} title={t('클릭하여 상세 보기 / 수정')}>
                    <td className="p-3 font-mono font-black text-blue-700">{r.code}</td>
                    <td className="p-3 font-bold text-slate-800 max-w-[280px] truncate">{r.name}</td>
                    <td className="p-3">{r.region ? <span className={`px-2 py-0.5 rounded text-xs font-bold ${r.region === 'domestic' ? 'bg-emerald-50 text-emerald-700' : 'bg-violet-50 text-violet-700'}`}>{t(REGION_LABEL[r.region])}</span> : '-'}</td>
                    <td className="p-3 text-slate-600">{countryLabel(r.country, lang) || '-'}</td>
                    <td className="p-3"><GradeBadge grade={r.grade} /></td>
                    <td className="p-3"><div className="flex flex-wrap gap-1 max-w-[260px]">{(r.handled_models || []).length ? (r.handled_models || []).map(m => <span key={m} className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[11px] font-bold text-slate-600">{m}</span>) : <span className="text-slate-400 text-xs">-</span>}</div></td>
                    <td className="p-3 text-slate-800">{main ? <>{main.name}{main.position ? <span className="text-xs text-slate-400 ml-1">({main.position})</span> : null}</> : <span className="text-slate-400">-</span>}</td>
                    <td className="p-3 font-mono text-slate-600">{main?.phone || '-'}</td>
                    <td className="p-3 text-slate-600">{main?.email ? <a href={`mailto:${main.email}`} onClick={e => e.stopPropagation()} className="text-blue-600 hover:underline">{main.email}</a> : '-'}</td>
                    <td className="p-3 text-center text-slate-600">{cs.length}</td>
                    <td className="p-3">{r.is_active ? <span className="text-xs font-bold text-emerald-700">{t('사용')}</span> : <span className="text-xs font-bold text-slate-500">{t('사용 안 함')}</span>}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {editor && (
        <DealerEditorModal
          initial={editor.dealer} isNew={editor.isNew} isAdmin={isAdmin}
          existingCodes={rows.map(r => r.code)}
          initialContacts={editor.isNew ? [] : (byDealer[editor.dealer.code] || [])}
          onClose={() => setEditor(null)}
          onSaved={async () => { setEditor(null); await load(); onChanged?.() }}
        />
      )}
    </div>
  )
}

function DealerEditorModal({ initial, isNew, isAdmin, existingCodes, initialContacts, onClose, onSaved }: {
  initial: Dealer; isNew: boolean; isAdmin?: boolean; existingCodes: string[]
  initialContacts: DealerContact[]; onClose: () => void; onSaved: () => void
}) {
  const { t } = useLang()
  const [d, setD] = useState<Dealer>(initial)
  const [cs, setCs] = useState<DealerContact[]>(initialContacts.map(c => ({ ...c })))
  const [removed, setRemoved] = useState<string[]>([])
  const [saving, setSaving] = useState(false)

  const setF = (k: keyof Dealer, v: any) => setD(prev => ({ ...prev, [k]: v }))
  const setC = (i: number, k: keyof DealerContact, v: any) => setCs(prev => prev.map((c, j) => j === i ? { ...c, [k]: v } : c))
  const setPrimary = (i: number) => setCs(prev => prev.map((c, j) => ({ ...c, is_primary: j === i })))
  const removeContact = (i: number) => {
    const c = cs[i]
    if (c.id) setRemoved(r => [...r, c.id!])
    setCs(prev => prev.filter((_, j) => j !== i))
  }

  const save = async () => {
    const code = d.code.trim().toUpperCase()
    if (!code) return alert(t('거래처 코드를 입력하세요.'))
    if (!d.name.trim()) return alert(t('거래처명을 입력하세요.'))
    if (isNew && existingCodes.includes(code)) return alert(t('이미 등록된 거래처 코드입니다.'))
    const valid = cs.filter(c => c.name.trim())
    if (cs.some(c => !c.name.trim() && (c.phone || c.email))) return alert(t('담당자 이름을 입력하세요.'))
    if (valid.length && !valid.some(c => c.is_primary)) valid[0].is_primary = true

    setSaving(true)
    const row = {
      code, name: d.name.trim(), country: d.country?.trim() || null, is_active: d.is_active,
      region: d.region, grade: d.grade || null, address: d.address?.trim() || null, note: d.note?.trim() || null,
      handled_models: HANDLED_MODELS.filter(m => (d.handled_models || []).includes(m)),
      price_currency: d.price_currency === 'EUR' ? 'EUR' : 'USD',
      updated_at: new Date().toISOString(),
    }
    const res = isNew
      ? await supabase.from('dealers').insert([row])
      : await supabase.from('dealers').update(row).eq('code', initial.code)
    if (res.error) { setSaving(false); return alert(`${t('저장 실패')}: ${res.error.message}`) }

    if (removed.length) {
      const { error } = await supabase.from('dealer_contacts').delete().in('id', removed)
      if (error) { setSaving(false); return alert(`${t('담당자 삭제 실패')}: ${error.message}`) }
    }
    const now = new Date().toISOString()
    const clean = (c: DealerContact) => ({
      dealer_code: code, name: c.name.trim(), position: c.position?.trim() || null, phone: c.phone?.trim() || null,
      email: c.email?.trim() || null, is_primary: !!c.is_primary, note: c.note?.trim() || null, updated_at: now,
    })
    for (const c of valid.filter(c => c.id)) {
      const { error } = await supabase.from('dealer_contacts').update(clean(c)).eq('id', c.id!)
      if (error) { setSaving(false); return alert(`${t('담당자 저장 실패')}: ${error.message}`) }
    }
    const fresh = valid.filter(c => !c.id).map(clean)
    if (fresh.length) {
      const { error } = await supabase.from('dealer_contacts').insert(fresh)
      if (error) { setSaving(false); return alert(`${t('담당자 저장 실패')}: ${error.message}`) }
    }
    setSaving(false)
    onSaved()
  }

  const del = async () => {
    if (!confirm(`${initial.code} ${initial.name}\n${t('거래처를 삭제하시겠습니까?')}\n${t('장비·서비스 이력·계정에 연결된 거래처는 삭제되지 않습니다. 거래가 끝난 곳은 \'사용 안 함\'으로 바꾸는 것을 권장합니다.')}`)) return
    setSaving(true)
    const { error } = await supabase.from('dealers').delete().eq('code', initial.code)
    setSaving(false)
    if (error) return alert(`${t('삭제 실패')}: ${error.message}`)
    onSaved()
  }

  const inp = 'w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:border-blue-500 outline-none'
  const lbl = 'block text-xs font-bold text-slate-600 mb-1'

  return (
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fade-in">
      <div className="bg-white rounded-3xl max-w-4xl w-full max-h-[92vh] overflow-y-auto p-8 shadow-2xl border border-slate-200">
        <div className="flex justify-between items-center mb-6 border-b pb-4">
          <h3 className="text-xl font-black text-slate-800">{isNew ? t('➕ 거래처 등록') : `🏢 ${initial.name}`}</h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700 text-2xl font-bold">✖</button>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
          <div>
            <label className={lbl}>{t('거래처 코드')} *</label>
            <input value={d.code} onChange={e => setF('code', e.target.value)} disabled={!isNew} className={`${inp} font-mono ${!isNew ? 'bg-slate-100 text-slate-500' : ''}`} placeholder="BA3TR4" />
          </div>
          <div className="col-span-1 md:col-span-3">
            <label className={lbl}>{t('거래처명')} *</label>
            <input value={d.name} onChange={e => setF('name', e.target.value)} className={inp} />
          </div>
          <div>
            <label className={lbl}>{t('구분')}</label>
            <select value={d.region || ''} onChange={e => setF('region', e.target.value || null)} className={inp}>
              <option value="domestic">{t('국내')}</option>
              <option value="overseas">{t('해외')}</option>
            </select>
          </div>
          <div>
            <label className={lbl}>{t('국가')}</label>
            <CountryInput value={d.country || ''} onChange={v => setF('country', v)} className={inp} />
          </div>
          <div>
            <label className={lbl}>{t('대리점 등급')}</label>
            <select value={d.grade || ''} onChange={e => setF('grade', e.target.value || null)} className={inp}>
              <option value="">{t('미지정')}</option>
              <option value="branch">{t('지사')}</option>
              <option value="exclusive">{t('독점')}</option>
              <option value="non_exclusive">{t('비독점')}</option>
              <option value="partner">{t('파트너')}</option>
            </select>
          </div>
          <div>
            <label className={lbl}>{t('가격표 통화')}</label>
            <select value={d.price_currency || 'USD'} onChange={e => setF('price_currency', e.target.value)} className={inp}>
              <option value="USD">USD ($)</option>
              <option value="EUR">EUR (€)</option>
            </select>
          </div>
          <div>
            <label className={lbl}>{t('상태')}</label>
            <select value={d.is_active ? '1' : '0'} onChange={e => setF('is_active', e.target.value === '1')} className={inp}>
              <option value="1">{t('사용')}</option>
              <option value="0">{t('사용 안 함')}</option>
            </select>
          </div>
          <div className="col-span-2 md:col-span-4">
            <label className={lbl}>{t('취급 장비')} <span className="font-normal text-slate-400">({t('여러 개 선택 가능')})</span></label>
            <div className="flex flex-wrap gap-2">
              {HANDLED_MODELS.map(m => {
                const on = (d.handled_models || []).includes(m)
                return (
                  <button key={m} type="button" onClick={() => setF('handled_models', on ? (d.handled_models || []).filter(x => x !== m) : [...(d.handled_models || []), m])}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition ${on ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'}`}>
                    {on ? '✓ ' : ''}{m}
                  </button>
                )
              })}
            </div>
          </div>
          <div className="col-span-2 md:col-span-4">
            <label className={lbl}>{t('주소')}</label>
            <input value={d.address || ''} onChange={e => setF('address', e.target.value)} className={inp} />
          </div>
          <div className="col-span-2 md:col-span-4">
            <label className={lbl}>{t('메모')}</label>
            <textarea value={d.note || ''} onChange={e => setF('note', e.target.value)} rows={2} className={inp} />
          </div>
        </div>

        <div className="flex justify-between items-center mb-3">
          <h4 className="font-black text-slate-800">{t('담당자')} <span className="text-xs font-medium text-slate-400">({t('대표 담당자는 목록에 표시됩니다')})</span></h4>
          <button onClick={() => setCs(prev => [...prev, { ...emptyContact(d.code), is_primary: prev.length === 0 }])} className="text-xs font-bold bg-slate-800 hover:bg-slate-900 text-white px-3 py-1.5 rounded-lg">{t('➕ 담당자 추가')}</button>
        </div>
        <div className="border border-slate-200 rounded-xl overflow-x-auto mb-6">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-600 text-xs">
              <tr>
                <th className="p-2 w-14">{t('대표')}</th><th className="p-2">{t('이름')} *</th><th className="p-2">{t('직책 / 역할')}</th>
                <th className="p-2">{t('연락처')}</th><th className="p-2">{t('이메일')}</th><th className="p-2">{t('메모')}</th><th className="p-2 w-10"></th>
              </tr>
            </thead>
            <tbody>
              {cs.length === 0 ? (
                <tr><td colSpan={7} className="p-5 text-center text-slate-400 text-xs">{t('등록된 담당자가 없습니다.')}</td></tr>
              ) : cs.map((c, i) => (
                <tr key={c.id || `new-${i}`} className="border-t border-slate-100">
                  <td className="p-2 text-center"><input type="radio" name="primary" checked={c.is_primary} onChange={() => setPrimary(i)} /></td>
                  <td className="p-2"><input value={c.name} onChange={e => setC(i, 'name', e.target.value)} className={inp} /></td>
                  <td className="p-2"><input value={c.position || ''} onChange={e => setC(i, 'position', e.target.value)} className={inp} placeholder={t('서비스, 구매 등')} /></td>
                  <td className="p-2"><input value={c.phone || ''} onChange={e => setC(i, 'phone', e.target.value)} className={`${inp} font-mono`} /></td>
                  <td className="p-2"><input type="email" value={c.email || ''} onChange={e => setC(i, 'email', e.target.value)} className={inp} /></td>
                  <td className="p-2"><input value={c.note || ''} onChange={e => setC(i, 'note', e.target.value)} className={inp} /></td>
                  <td className="p-2 text-center"><button onClick={() => removeContact(i)} className="text-rose-500 hover:text-rose-700 font-bold" title={t('삭제')}>✕</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex justify-between items-center border-t pt-4">
          <div>
            {!isNew && isAdmin && <button onClick={del} disabled={saving} className="text-sm font-bold text-rose-600 hover:text-rose-800 px-3 py-2">{t('🗑 거래처 삭제')}</button>}
          </div>
          <div className="flex gap-2">
            <button onClick={onClose} className="px-5 py-2.5 rounded-lg border border-slate-300 font-bold text-slate-700 hover:bg-slate-50">{t('취소')}</button>
            <button onClick={save} disabled={saving} className="px-6 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold disabled:opacity-50">{saving ? t('저장 중...') : t('저장')}</button>
          </div>
        </div>
      </div>
    </div>
  )
}
