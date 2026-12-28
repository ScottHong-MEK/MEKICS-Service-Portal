'use client'

// 💹 매출 분석 (마케팅팀 매출 DB 기반)
//  - 엑셀 업로드: 'DB' 시트를 그대로 올리면, 같은 '매출월' 데이터는 새 파일로 교체
//  - 거래처명 → 거래처 코드는 sales_customer_map 으로 연결 (처음 보는 이름은 아래에서 바로 지정)
//  - 거래처 TOP 에서 거래처를 누르면 월별·품목별 매출과 전체 내역을 볼 수 있음
//  - 기간 / 국내·해외 / 품목구분(서비스 등) 필터 → 월별 추이, 구분별 합계, 거래처·품목 TOP

import { useEffect, useMemo, useState } from 'react'
import * as XLSX from 'xlsx'
import { supabase } from '../lib/supabase'
import { fetchAll, chunk } from '../lib/fetchAll'
import { useLang } from '../lib/i18n'
import { DealerPicker } from './Dealers'
import { SalesCustomerModal } from './SalesCustomerModal'

export type Line = {
  id?: number; year: number | null; quarter: string | null; month: number | null; sales_month: string | null; sales_date: string | null
  continent: string | null; country: string | null; customer_name: string | null; item_code: string | null; item_name: string | null; spec: string | null
  qty: number | null; currency: string | null; fx_rate: number | null; unit_price: number | null; amount_fx: number | null; amount_krw: number | null
  sales_rep: string | null; dept: string | null; region: string | null; cat_l: string | null; cat_m: string | null; cat_s: string | null
  trade_type: string | null; item_type: string | null; item_type2: string | null; item_type3: string | null; batch?: string | null
}

// 엑셀 머리글 → DB 칸
const HEADER_MAP: Record<string, keyof Line> = {
  '년': 'year', '분기': 'quarter', '월': 'month', '매출월': 'sales_month', '매출일': 'sales_date', '대륙': 'continent', '국가': 'country',
  '거래처명': 'customer_name', '품목': 'item_code', '품목명': 'item_name', '규격': 'spec', '수량': 'qty', '화폐': 'currency', '환율': 'fx_rate',
  '단가': 'unit_price', '매출액(외화)': 'amount_fx', '매출액(원화)': 'amount_krw', '영업담당': 'sales_rep', '담당부서': 'dept', '지역': 'region',
  '대분류': 'cat_l', '중분류': 'cat_m', '소분류': 'cat_s', '거래구분': 'trade_type', '품목구분': 'item_type', '품목구분2': 'item_type2', '품목구분3': 'item_type3',
}
const ITEM_TYPES = ['Service', 'Product', 'Consumable', '3rd Part', 'Option', '기타']
// 매출 구분 — 마케팅팀 엑셀의 '지역 / 거래구분 / 담당부서' 값 그대로 사용
//  국내·해외 = 지역, 지사 = 거래구분 '지사-…', SKD = 거래구분 'SKD', 서비스 = 담당부서 '서비스' 중 SKD 제외 (보상판매 장비 포함)
// 실적에서 빼는 건: 중국 사업 철수 정리분 (연태세종 반품 — 회사 결정으로 넘어온 마이너스). 데이터는 그대로 두고 집계에서만 제외
export const isChinaExit = (l: { customer_name?: string | null }) => /^yantai sejong/i.test(String(l.customer_name || '').trim())
export type SalesSeg = 'all' | '국내' | '해외' | '지사' | 'SKD' | '서비스'
export const SALES_SEGS: SalesSeg[] = ['all', '국내', '해외', '지사', 'SKD', '서비스']
export const inSeg = (l: { region?: string | null; trade_type?: string | null; dept?: string | null }, s: SalesSeg) =>
  s === 'all' ? true
  : s === '국내' || s === '해외' ? l.region === s
  : s === '지사' ? String(l.trade_type || '').startsWith('지사')
  : s === 'SKD' ? l.trade_type === 'SKD'
  : l.dept === '서비스' && l.trade_type !== 'SKD'
const TYPE_COLOR: Record<string, string> = {
  Service: 'bg-rose-500', Product: 'bg-blue-600', Consumable: 'bg-emerald-500', '3rd Part': 'bg-amber-500', Option: 'bg-violet-500', '기타': 'bg-slate-400',
}

const num = (v: any) => {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[,\s₩]/g, ''))
  return Number.isFinite(n) ? n : null
}
const int = (v: any) => { const m = String(v ?? '').match(/\d+/); return m ? Number(m[0]) : null }
const txt = (v: any) => { const s = String(v ?? '').trim(); return s ? s : null }
const toDate = (v: any): string | null => {
  if (!v) return null
  if (v instanceof Date && !isNaN(+v)) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`
  const m = String(v).match(/(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})/)
  return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : null
}
const toMonth = (v: any, date: string | null): string | null => {
  const m = String(v ?? '').match(/(\d{4})[.\-/](\d{1,2})/)
  if (m) return `${m[1]}.${m[2].padStart(2, '0')}`
  return date ? `${date.slice(0, 4)}.${date.slice(5, 7)}` : null
}

export const eok = (n: number) => `${(n / 1e8).toFixed(2)}억`
export const won = (n: number) => `₩${Math.round(n).toLocaleString()}`

export function SalesAnalysisTab({ dealers, canUpload, onUploaded }: { dealers: Record<string, string>; canUpload?: boolean; onUploaded?: () => void | Promise<void> }) {
  const { t } = useLang()
  const [lines, setLines] = useState<Line[]>([])
  const [map, setMap] = useState<Record<string, string | null>>({})
  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [region, setRegion] = useState<SalesSeg>('all')
  const [types, setTypes] = useState<string[]>([])          // 비어 있으면 전체
  const [assign, setAssign] = useState<Record<string, string>>({})
  const [picked, setPicked] = useState<string | null>(null)   // 상세를 볼 거래처 (거래처 코드 또는 '? 이름')

  const load = async () => {
    setLoading(true)
    try {
      const [ls, mp] = await Promise.all([
        fetchAll<Line>((f, to2) => supabase.from('sales_lines').select('*').order('sales_date').order('id').range(f, to2)),
        fetchAll<any>((f, to2) => supabase.from('sales_customer_map').select('sales_name, dealer_code').range(f, to2)),
      ])
      setLines(ls)
      setMap(Object.fromEntries(mp.map(m => [m.sales_name, m.dealer_code])))
    } catch (err: any) {
      alert(`${t('불러오기 실패')}: ${err.message}`)
    }
    setLoading(false)
  }
  useEffect(() => { load() }, [])   // eslint-disable-line react-hooks/exhaustive-deps

  const months = useMemo(() => Array.from(new Set(lines.map(l => l.sales_month).filter(Boolean) as string[])).sort(), [lines])
  useEffect(() => { if (months.length && !from) { const y = String(new Date().getFullYear()); const ym = months.filter(m => m.startsWith(y)); setFrom(ym[0] || months[0]); setTo(ym[ym.length - 1] || months[months.length - 1]) } }, [months])   // 기본: 올해   // eslint-disable-line react-hooks/exhaustive-deps

  // base: 기간 + 품목구분만 적용 (카드용) / rows: 구분까지 적용 (그래프·표용)
  const inPeriod = (l: Line) => { const m = l.sales_month || ''; return !((from && m < from) || (to && m > to)) }
  const exitAmt = lines.filter(l => isChinaExit(l) && inPeriod(l)).reduce((a, l) => a + (Number(l.amount_krw) || 0), 0)
  const base = useMemo(() => lines.filter(l => {
    const m = l.sales_month || ''
    if (from && m < from) return false
    if (to && m > to) return false
    if (isChinaExit(l)) return false
    if (types.length && !types.includes(l.item_type || '기타')) return false
    return true
  }), [lines, from, to, types])
  const rows = useMemo(() => base.filter(l => inSeg(l, region)), [base, region])

  const amt = (l: Line) => Number(l.amount_krw) || 0
  const baseTotal = base.reduce((a, l) => a + amt(l), 0)
  const segAmt = (k: SalesSeg) => base.filter(l => inSeg(l, k)).reduce((a, l) => a + amt(l), 0)

  const dealerOf = (name?: string | null) => (name ? map[name] : null) || null
  const custKey = (l: Line) => l.customer_name ? (dealerOf(l.customer_name) || `? ${l.customer_name}`) : null
  const custKeyLabel = (k: string) => k.startsWith('? ') ? `${k.slice(2)} (${t('미매칭')})` : `${dealers[k] || k} (${k})`

  // 그룹 합계
  const group = (key: (l: Line) => string | null | undefined, limit = 12) => {
    const g: Record<string, { amt: number; qty: number; n: number }> = {}
    for (const l of rows) {
      const k = key(l) || t('미분류')
      const e = (g[k] ||= { amt: 0, qty: 0, n: 0 })
      e.amt += amt(l); e.qty += Number(l.qty) || 0; e.n += 1
    }
    return Object.entries(g).sort((a, b) => b[1].amt - a[1].amt).slice(0, limit)
  }

  // 월별 (품목구분별 누적)
  const byMonth = useMemo(() => {
    const ms = months.filter(m => (!from || m >= from) && (!to || m <= to))
    return ms.map(m => {
      const seg: Record<string, number> = {}
      let tot = 0
      for (const l of rows) if (l.sales_month === m) { const k = ITEM_TYPES.includes(l.item_type || '') ? l.item_type! : '기타'; seg[k] = (seg[k] || 0) + amt(l); tot += amt(l) }
      return { m, tot, seg }
    })
  }, [rows, months, from, to])
  const maxMonth = Math.max(1, ...byMonth.map(x => x.tot))

  const unmapped = useMemo(() => {
    const s: Record<string, number> = {}
    for (const l of lines) if (l.customer_name && !dealerOf(l.customer_name)) s[l.customer_name] = (s[l.customer_name] || 0) + amt(l)
    return Object.entries(s).sort((a, b) => b[1] - a[1])
  }, [lines, map])   // eslint-disable-line react-hooks/exhaustive-deps

  const saveAssign = async (name: string) => {
    const code = assign[name]
    if (!code) return
    const { error } = await supabase.from('sales_customer_map').upsert([{ sales_name: name, dealer_code: code, confirmed: true, note: '포털에서 지정', updated_at: new Date().toISOString() }], { onConflict: 'sales_name' })
    if (error) return alert(`${t('저장 실패')}: ${error.message}`)
    setMap(m => ({ ...m, [name]: code }))
  }

  // 📤 엑셀 업로드
  const onUpload = async (file: File) => {
    setUploading(true)
    try {
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true })
      const ws = wb.Sheets['DB'] || wb.Sheets[wb.SheetNames.find(n => {
        const r = XLSX.utils.sheet_to_json<any[]>(wb.Sheets[n], { header: 1 })[0] || []
        return r.includes('거래처명') && r.includes('매출액(원화)')
      }) || wb.SheetNames[0]]
      const raw = XLSX.utils.sheet_to_json<Record<string, any>>(ws, { defval: null })
      // 🛡️ 형식 확인 — 기존 데이터를 지우기 전에 막음 (OMEGA 매출현황을 여기에 올려 금액이 비워지던 문제 방지)
      const heads = new Set(raw.slice(0, 50).flatMap(r => Object.keys(r)).map(h => h.replace(/\s+/g, '')))
      if (heads.has('LOT번호') || heads.has('매출액(자사)')) {
        setUploading(false)
        return alert(t("이 파일은 OMEGA 매출현황입니다. 위쪽 '시리얼별 판매 내역' 탭의 초록색 '매출현황 업로드' 버튼으로 올려 주세요.\n\n기존 데이터는 바뀌지 않았습니다."))
      }
      const missing = ['거래처명', '매출액(원화)', '담당부서', '품목구분'].filter(h => !heads.has(h))
      if (missing.length) {
        setUploading(false)
        return alert(`${t('필요한 머리글이 없어 올리지 않았습니다. 기존 데이터는 바뀌지 않았습니다.')}\n\n${missing.join(', ')}`)
      }
      const batch = `${file.name} · ${new Date().toISOString()}`
      const parsed: Line[] = raw.map(r0 => {
        // 머리글 앞뒤 공백 제거 (예: ' 지역 ' → '지역')
        const r: Record<string, any> = {}
        for (const [k, v] of Object.entries(r0)) r[String(k).replace(/\s+/g, '')] = v
        const o: any = {}
        for (const [h, col] of Object.entries(HEADER_MAP)) o[col] = r[h.replace(/\s+/g, '')]
        const date = toDate(o.sales_date)
        const y = int(o.year), mo = int(o.month)
        // 매출월이 비어 있으면 년 + 월로 채움 (예: 2026년 11월 → 2026.11)
        const sm = toMonth(o.sales_month, date) || (y && mo ? `${y}.${String(mo).padStart(2, '0')}` : null)
        return {
          year: y, quarter: txt(o.quarter), month: mo, sales_month: sm, sales_date: date,
          continent: txt(o.continent), country: txt(o.country), customer_name: txt(o.customer_name), item_code: txt(o.item_code), item_name: txt(o.item_name),
          spec: txt(o.spec), qty: num(o.qty), currency: txt(o.currency), fx_rate: num(o.fx_rate), unit_price: num(o.unit_price), amount_fx: num(o.amount_fx),
          amount_krw: num(o.amount_krw), sales_rep: txt(o.sales_rep), dept: txt(o.dept), region: txt(o.region), cat_l: txt(o.cat_l), cat_m: txt(o.cat_m),
          cat_s: txt(o.cat_s), trade_type: txt(o.trade_type), item_type: txt(o.item_type), item_type2: txt(o.item_type2), item_type3: txt(o.item_type3), batch,
        }
      }).filter(l => l.sales_month && l.customer_name)
      if (parsed.length === 0) { setUploading(false); return alert(t("올릴 데이터가 없습니다. 'DB' 시트와 머리글(거래처명, 매출월, 매출액(원화) 등)을 확인해 주세요.")) }
      const noAmt = parsed.filter(l => l.amount_krw === null).length
      if (noAmt > parsed.length / 2) {
        setUploading(false)
        return alert(`${t('금액이 비어 있는 줄이 절반을 넘어 올리지 않았습니다. 기존 데이터는 바뀌지 않았습니다.')} (${noAmt.toLocaleString()} / ${parsed.length.toLocaleString()})`)
      }
      const ms = Array.from(new Set(parsed.map(l => l.sales_month!))).sort()
      const sum = parsed.reduce((a, l) => a + (l.amount_krw || 0), 0)
      if (!confirm(`${parsed.length.toLocaleString()}${t('건')} · ${ms[0]} ~ ${ms[ms.length - 1]} · ${eok(sum)}\n\n${t('같은 매출월의 기존 데이터는 이 파일로 교체됩니다. 올리시겠습니까?')}`)) { setUploading(false); return }
      // 새 데이터를 먼저 넣고, 다 들어간 뒤에 같은 매출월의 예전 데이터를 지움 (중간에 실패해도 기존 데이터가 남도록)
      const { data: last, error: lastErr } = await supabase.from('sales_lines').select('id').order('id', { ascending: false }).limit(1)
      if (lastErr) throw new Error(lastErr.message)
      const lastId = last?.[0]?.id ?? 0
      try {
        for (const part of chunk(parsed, 500)) {
          const { error } = await supabase.from('sales_lines').insert(part)
          if (error) throw new Error(error.message)
        }
      } catch (e) {
        await supabase.from('sales_lines').delete().eq('batch', batch)   // 넣다 만 줄 되돌리기
        throw e
      }
      for (const part of chunk(ms, 50)) {
        const { error } = await supabase.from('sales_lines').delete().in('sales_month', part).lte('id', lastId)
        if (error) throw new Error(error.message)
      }
      alert(`${t('업로드 완료')}: ${parsed.length.toLocaleString()}${t('건')}`)
      setFrom(''); setTo('')
      await load()
      if (onUploaded) await onUploaded()
    } catch (err: any) {
      alert(`${t('업로드 실패')}: ${err.message}`)
    }
    setUploading(false)
  }

  const chip = (on: boolean) => `px-3 py-1.5 rounded-lg border text-xs font-bold transition ${on ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`
  const card = 'bg-white p-5 rounded-2xl border border-slate-200 shadow-sm'

  const Table = ({ title, data, label, showQty, onPick, hint }: { title: string; data: [string, { amt: number; qty: number; n: number }][]; label?: (k: string) => string; showQty?: boolean; onPick?: (k: string) => void; hint?: string }) => {
    const max = Math.max(1, ...data.map(d => d[1].amt))
    return (
      <div className={card}>
        <h4 className="font-black text-slate-800 mb-3">{title}{hint ? <span className="ml-2 text-[11px] font-medium text-slate-400">{hint}</span> : null}</h4>
        {data.length === 0 ? <p className="text-sm text-slate-400 py-4 text-center">{t('데이터가 없습니다.')}</p> : (
          <div className="space-y-1.5">
            {data.map(([k, v], i) => (
              <div key={k} onClick={onPick ? () => onPick(k) : undefined} role={onPick ? 'button' : undefined} tabIndex={onPick ? 0 : undefined}
                onKeyDown={onPick ? e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(k) } } : undefined}
                className={`text-xs ${onPick ? 'cursor-pointer rounded-lg -mx-2 px-2 py-0.5 hover:bg-blue-50 focus:outline-none focus:ring-2 focus:ring-blue-300' : ''}`}>
                <div className="flex justify-between gap-2">
                  <span className="truncate text-slate-700 font-medium"><span className="text-slate-400 font-bold mr-1.5">{i + 1}</span>{label ? label(k) : k}</span>
                  <span className="font-mono font-bold text-slate-800 whitespace-nowrap">{eok(v.amt)}{showQty ? <span className="text-slate-400 font-normal ml-1.5">· {v.qty.toLocaleString()}{t('개')}</span> : null}</span>
                </div>
                <div className="h-1.5 bg-slate-100 rounded mt-0.5"><div className="h-1.5 bg-blue-500 rounded" style={{ width: `${(v.amt / max) * 100}%` }} /></div>
              </div>
            ))}
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-5 animate-fade-in">
      {/* 필터 + 업로드 */}
      <div className={`${card} flex flex-wrap items-center gap-2`}>
        <span className="text-xs font-bold text-slate-500">{t('기간')}:</span>
        <select value={from} onChange={e => setFrom(e.target.value)} className="border border-slate-200 rounded-lg px-2 py-1.5 text-xs">{months.map(m => <option key={m} value={m}>{m}</option>)}</select>
        <span className="text-slate-400">~</span>
        <select value={to} onChange={e => setTo(e.target.value)} className="border border-slate-200 rounded-lg px-2 py-1.5 text-xs">{months.map(m => <option key={m} value={m}>{m}</option>)}</select>
        <span className="text-xs font-bold text-slate-500 ml-3">{t('구분')}:</span>
        {SALES_SEGS.map(k => <button key={k} onClick={() => setRegion(k)} className={chip(region === k)}>{k === 'all' ? t('전체') : t(k)}</button>)}
        <span className="text-xs font-bold text-slate-500 ml-3">{t('품목구분')}:</span>
        <button onClick={() => setTypes([])} className={chip(types.length === 0)}>{t('전체')}</button>
        {ITEM_TYPES.map(k => <button key={k} onClick={() => setTypes(ts => ts.includes(k) ? ts.filter(x => x !== k) : [...ts, k])} className={chip(types.includes(k))}>{k === 'Service' ? `🛠️ ${k}` : k}</button>)}
        <div className="ml-auto flex items-center gap-2">
          {canUpload && (
            <label className={`cursor-pointer bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold px-4 py-2 rounded-lg ${uploading ? 'opacity-50 pointer-events-none' : ''}`}>
              {uploading ? t('업로드 중...') : t('📤 매출 엑셀 업로드')}
              <input type="file" accept=".xlsx,.xls" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) onUpload(f); e.target.value = '' }} />
            </label>
          )}
        </div>
      </div>

      {loading ? <div className={`${card} text-center text-slate-400 py-16`}>{t('불러오는 중...')}</div> : lines.length === 0 ? (
        <div className={`${card} text-center py-16`}>
          <p className="text-slate-600 font-bold">{t('아직 매출 데이터가 없습니다.')}</p>
          <p className="text-xs text-slate-400 mt-1">{t("마케팅팀 매출 엑셀('DB' 시트)을 오른쪽 위 업로드 버튼으로 올려 주세요.")}</p>
        </div>
      ) : (
        <>
          {/* KPI */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
            <div onClick={() => setRegion('all')} className={`${card} cursor-pointer hover:border-slate-400 ${region === 'all' ? 'ring-2 ring-slate-800' : ''}`}><p className="text-xs font-bold text-slate-500">{t('매출 합계')}</p><p className="text-2xl font-black text-slate-800 mt-1">{eok(baseTotal)}</p><p className="text-[11px] text-slate-400 mt-1">{won(baseTotal)} · {base.length.toLocaleString()}{t('건')}</p></div>
            {([['국내', 'text-emerald-700'], ['해외', 'text-violet-700'], ['지사', 'text-sky-700'], ['SKD', 'text-orange-700'], ['서비스', 'text-rose-600']] as [SalesSeg, string][]).map(([k, c]) => {
              const v = segAmt(k)
              return (
                <div key={k} onClick={() => setRegion(region === k ? 'all' : k)} className={`${card} cursor-pointer hover:border-slate-400 ${region === k ? 'ring-2 ring-slate-800' : ''}`}><p className={`text-xs font-bold ${c}`}>{k === '서비스' ? '🛠️ ' : ''}{t(k)}</p><p className={`text-2xl font-black mt-1 ${c}`}>{eok(v)}</p><p className="text-[11px] text-slate-400 mt-1">{baseTotal ? `${((v / baseTotal) * 100).toFixed(1)}% ${t('비중')}` : '-'}</p>{k === 'SKD' && exitAmt ? <p className="text-[10px] text-slate-400 mt-0.5" title="Yantai Sejong">{t('중국 철수 정리분 제외')} ({eok(exitAmt)})</p> : null}</div>
              )
            })}
          </div>

          {/* 월별 추이 */}
          <div className={card}>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <h4 className="font-black text-slate-800">{t('월별 매출')}</h4>
              <div className="flex flex-wrap gap-3 text-[11px] text-slate-500">{ITEM_TYPES.map(k => <span key={k} className="flex items-center gap-1"><span className={`w-2.5 h-2.5 rounded-sm ${TYPE_COLOR[k]}`} />{k}</span>)}</div>
            </div>
            <div className="flex items-end gap-2 h-56">
              {byMonth.map(x => (
                <div key={x.m} className="flex-1 flex flex-col items-center justify-end h-full min-w-[28px]" title={`${x.m} · ${won(x.tot)}`}>
                  <span className="text-[10px] font-bold text-slate-600 mb-1 whitespace-nowrap">{(x.tot / 1e8).toFixed(1)}</span>
                  <div className="w-full max-w-[44px] flex flex-col-reverse rounded-t overflow-hidden" style={{ height: `${(x.tot / maxMonth) * 85}%` }}>
                    {ITEM_TYPES.map(k => x.seg[k] ? <div key={k} className={TYPE_COLOR[k]} style={{ height: `${(x.seg[k] / x.tot) * 100}%` }} title={`${k} ${won(x.seg[k])}`} /> : null)}
                  </div>
                  <span className="text-[10px] text-slate-500 mt-1.5">{x.m.slice(2)}</span>
                </div>
              ))}
            </div>
            <p className="text-[10px] text-slate-400 mt-2 text-right">{t('막대 위 숫자: 억 원')}</p>
          </div>

          {/* 구분별 */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            <Table title={t('품목구분별')} data={group(l => l.item_type)} />
            <Table title={t('거래구분별')} data={group(l => l.trade_type)} />
            <Table title={t('담당자별')} data={group(l => l.sales_rep ? `${l.sales_rep}${l.dept ? ` (${l.dept})` : ''}` : null, 15)} />
            <Table title={t('제품군별 (품목구분2)')} data={group(l => l.item_type2 === 'VENt' ? 'VENT' : l.item_type2)} />
            <Table title={t('모델별 (품목구분3)')} data={group(l => l.item_type3, 15)} />
            <Table title={t('국가별')} data={group(l => l.country, 15)} />
            <Table title={t('거래처 TOP 15')} data={group(custKey, 15)} label={custKeyLabel}
              onPick={k => setPicked(k)} hint={t('누르면 상세')} />
          </div>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <Table title={t('품목 TOP 20 (금액)')} data={group(l => l.item_code ? `${l.item_code} · ${l.item_name || ''}` : null, 20)} showQty />
            <Table title={t('대분류 / 중분류')} data={group(l => [l.cat_l, l.cat_m].filter(Boolean).join(' / ') || null, 20)} />
          </div>

          {picked && (
            <SalesCustomerModal title={custKeyLabel(picked)} rows={rows.filter(l => custKey(l) === picked)} onClose={() => setPicked(null)}
              filter={[`${from} ~ ${to}`, region === 'all' ? '' : t(region), types.join(', ')].filter(Boolean).join(' · ')} />
          )}

          {/* 미매칭 거래처 */}
          {canUpload && unmapped.length > 0 && (
            <div className={`${card} border-amber-300`}>
              <h4 className="font-black text-amber-700 mb-1">⚠️ {t('거래처 코드가 연결되지 않은 이름')} ({unmapped.length})</h4>
              <p className="text-xs text-slate-500 mb-3">{t('거래처를 고르고 저장하면 다음 업로드부터 자동으로 연결됩니다.')}</p>
              <div className="space-y-2">
                {unmapped.map(([name, a]) => (
                  <div key={name} className="grid grid-cols-1 md:grid-cols-[1fr_120px_1fr_auto] gap-2 items-center text-sm">
                    <span className="font-bold text-slate-800 truncate">{name}</span>
                    <span className="font-mono text-xs text-slate-500">{eok(a)}</span>
                    <DealerPicker dealers={dealers} value={assign[name] || ''} onChange={c => setAssign(s => ({ ...s, [name]: c }))}
                      className="w-full border border-slate-300 rounded-lg px-3 py-1.5 text-sm" />
                    <button disabled={!assign[name]} onClick={() => saveAssign(name)} className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold disabled:opacity-40">{t('저장')}</button>
                  </div>
                ))}
              </div>
            </div>
          )}
          <p className="text-[11px] text-slate-400 text-right">{t('출처: 마케팅팀 매출 DB')} · {lines.length.toLocaleString()}{t('건')} · {months[0]} ~ {months[months.length - 1]}</p>
        </>
      )}
    </div>
  )
}
