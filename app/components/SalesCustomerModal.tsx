'use client'

// 🏢 거래처별 매출 상세 — 매출 분석의 '거래처 TOP'에서 거래처를 누르면 열림
//  화면에서 고른 기간·구분·품목구분 필터가 적용된 줄만 받아서 보여줌

import { useEffect, useMemo, useState } from 'react'
import { useLang } from '../lib/i18n'
import { won, type Line } from './SalesAnalysis'

const PAGE = 200
const amt = (l: Line) => Number(l.amount_krw) || 0

export function SalesCustomerModal({ title, rows, filter, onClose }: { title: string; rows: Line[]; filter: string; onClose: () => void }) {
  const { t } = useLang()
  const [view, setView] = useState<'items' | 'lines'>('items')
  const [month, setMonth] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [limit, setLimit] = useState(PAGE)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const total = rows.reduce((a, l) => a + amt(l), 0)
  const months = useMemo(() => {
    const g: Record<string, number> = {}
    for (const l of rows) { const m = l.sales_month || '-'; g[m] = (g[m] || 0) + amt(l) }
    return Object.entries(g).sort((a, b) => a[0].localeCompare(b[0]))
  }, [rows])

  const shown = useMemo(() => {
    const k = q.trim().toLowerCase()
    return rows
      .filter(l => (!month || (l.sales_month || '-') === month) && (!k || `${l.item_code || ''} ${l.item_name || ''} ${l.spec || ''}`.toLowerCase().includes(k)))
      .sort((a, b) => (b.sales_date || b.sales_month || '').replace(/\./g, '-').localeCompare((a.sales_date || a.sales_month || '').replace(/\./g, '-')) || amt(b) - amt(a))
  }, [rows, month, q])
  const shownTotal = shown.reduce((a, l) => a + amt(l), 0)

  const items = useMemo(() => {
    const g: Record<string, { code: string; name: string; type: string; qty: number; amt: number; n: number; last: string }> = {}
    for (const l of shown) {
      const k = l.item_code || l.item_name || '-'
      const e = (g[k] ||= { code: l.item_code || '', name: l.item_name || '', type: l.item_type || '', qty: 0, amt: 0, n: 0, last: '' })
      e.qty += Number(l.qty) || 0; e.amt += amt(l); e.n += 1
      const m = l.sales_month || ''; if (m > e.last) e.last = m
    }
    return Object.values(g).sort((a, b) => b.amt - a.amt || b.qty - a.qty)
  }, [shown])

  const tab = (on: boolean) => `px-3 py-1.5 rounded-lg border text-xs font-bold ${on ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`
  const th = 'px-3 py-2 text-left font-bold text-slate-500 whitespace-nowrap'
  const td = 'px-3 py-2 text-slate-700'
  const count = view === 'items' ? items.length : shown.length

  return (
    <div onClick={onClose} className="fixed inset-0 !m-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 z-50">
      <div onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={title} className="bg-white rounded-2xl shadow-2xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="flex items-start justify-between gap-4 p-5 border-b border-slate-200">
          <div className="min-w-0">
            <h3 className="text-lg font-black text-slate-800 truncate">{title}</h3>
            <p className="text-xs text-slate-500 mt-1">{filter}</p>
          </div>
          <div className="flex items-start gap-4 shrink-0">
            <div className="text-right"><p className="text-xl font-black text-blue-700 whitespace-nowrap">{won(total)}</p><p className="text-[11px] text-slate-400">{rows.length.toLocaleString()}{t('건')}</p></div>
            <button onClick={onClose} aria-label={t('닫기')} className="w-8 h-8 rounded-lg text-slate-500 hover:bg-slate-100 font-bold">✕</button>
          </div>
        </div>

        <div className="px-5 pt-4 space-y-3">
          <div className="flex flex-wrap gap-2">
            <button onClick={() => { setMonth(null); setLimit(PAGE) }} className={tab(!month)}>{t('전체')}</button>
            {months.map(([m, v]) => (
              <button key={m} onClick={() => { setMonth(month === m ? null : m); setLimit(PAGE) }} className={tab(month === m)}>{m}<span className={`ml-1.5 font-mono font-normal ${month === m ? 'text-slate-300' : 'text-slate-400'}`}>{Math.round(v / 1e4).toLocaleString()}{t('만')}</span></button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => { setView('items'); setLimit(PAGE) }} className={tab(view === 'items')}>{t('품목별 합계')}</button>
            <button onClick={() => { setView('lines'); setLimit(PAGE) }} className={tab(view === 'lines')}>{t('전체 내역')}</button>
            <input value={q} onChange={e => { setQ(e.target.value); setLimit(PAGE) }} placeholder={t('품목코드, 품목명 검색')} className="border border-slate-200 rounded-lg px-3 py-1.5 text-xs w-56" />
            <span className="ml-auto text-xs font-bold text-slate-600">{count.toLocaleString()}{t('건')} · {won(shownTotal)}</span>
          </div>
        </div>

        <div className="overflow-auto m-5 mt-3 border border-slate-200 rounded-xl">
          {count === 0 ? <p className="text-sm text-slate-400 py-10 text-center">{t('데이터가 없습니다.')}</p> : view === 'items' ? (
            <table className="w-full text-xs">
              <thead className="bg-slate-50 sticky top-0"><tr>
                <th className={th}>{t('품목')}</th><th className={th}>{t('품목명')}</th><th className={th}>{t('품목구분')}</th><th className={th}>{t('최근 매출월')}</th><th className={`${th} text-right`}>{t('수량')}</th><th className={`${th} text-right`}>{t('매출액')}</th>
              </tr></thead>
              <tbody>{items.slice(0, limit).map(x => (
                <tr key={x.code || x.name} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className={`${td} font-mono whitespace-nowrap`}>{x.code || '-'}</td><td className={td}>{x.name || '-'}</td><td className={`${td} whitespace-nowrap`}>{x.type || '-'}</td><td className={`${td} whitespace-nowrap`}>{x.last || '-'}</td>
                  <td className={`${td} text-right font-mono`}>{x.qty.toLocaleString()}</td><td className={`${td} text-right font-mono font-bold whitespace-nowrap`}>{won(x.amt)}</td>
                </tr>))}</tbody>
            </table>
          ) : (
            <table className="w-full text-xs">
              <thead className="bg-slate-50 sticky top-0"><tr>
                <th className={th}>{t('매출일')}</th><th className={th}>{t('품목')}</th><th className={th}>{t('품목명')}</th><th className={th}>{t('담당자')}</th><th className={`${th} text-right`}>{t('수량')}</th><th className={`${th} text-right`}>{t('매출액')}</th>
              </tr></thead>
              <tbody>{shown.slice(0, limit).map((l, i) => (
                <tr key={l.id ?? i} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className={`${td} whitespace-nowrap`}>{l.sales_date || l.sales_month || '-'}</td><td className={`${td} font-mono whitespace-nowrap`}>{l.item_code || '-'}</td><td className={td}>{l.item_name || '-'}</td><td className={`${td} whitespace-nowrap`}>{l.sales_rep || '-'}</td>
                  <td className={`${td} text-right font-mono`}>{l.qty === null ? '-' : Number(l.qty).toLocaleString()}</td><td className={`${td} text-right font-mono font-bold whitespace-nowrap`}>{won(amt(l))}</td>
                </tr>))}</tbody>
            </table>
          )}
          {count > limit && <button onClick={() => setLimit(n => n + PAGE)} className="w-full py-2.5 text-xs font-bold text-blue-700 border-t border-slate-200 hover:bg-slate-50">{t('더 보기')} ({limit.toLocaleString()} / {count.toLocaleString()})</button>}
        </div>
      </div>
    </div>
  )
}
