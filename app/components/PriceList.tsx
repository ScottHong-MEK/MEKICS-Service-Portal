'use client'

// 💲 부품 가격표 (사진 포함)
//  - 본사: 모델별로 3등급 가격(Exclusive / Authorized / Business Partner) + 지사 가격을 모두 보고, 사진을 바꿀 수 있음
//  - 대리점: my_price_list() 로 자기 등급 가격만 받음 (다른 등급 가격은 서버에서 아예 내려오지 않음)
//  - 사진: 처음 올린 사진은 사이트(public/parts)에 있고, 본사가 바꾼 사진은 Supabase 'part-photos' 보관함에 저장

import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import * as XLSX from 'xlsx'
import { supabase } from '../lib/supabase'
import { useLang } from '../lib/i18n'

const BUCKET = 'part-photos'
const BASE = '/MEKICS-Service-Portal'

type Item = {
  id?: number; model: string; section: string | null; order_code: string; parts_name: string | null; cycle: string | null; unit: string | null
  description: string | null; set_with: string | null; sort_order: number | null; photo_url: string | null
  price_exclusive?: number | null; price_authorized?: number | null; price_partner?: number | null; price_branch?: number | null
  price?: number | null; grade?: string | null
}

const GRADE_LABEL: Record<string, string> = { exclusive: 'Exclusive Distributor', non_exclusive: 'Authorized Distributor', partner: 'Business Partner', branch: 'Branch' }
const photoSrc = (u: string | null) => !u ? '' : /^https?:/.test(u) ? u : `${BASE}/${u.replace(/^\//, '')}`
const money = (v: number | null | undefined) => v === null || v === undefined ? '-' : `$${Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 })}`

export function PriceListTab({ isDealer, canEdit }: { isDealer: boolean; canEdit: boolean }) {
  const { t } = useLang()
  const [items, setItems] = useState<Item[]>([])
  const [loading, setLoading] = useState(true)
  const [model, setModel] = useState('')
  const [q, setQ] = useState('')
  const [zoom, setZoom] = useState<Item | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const target = useRef<Item | null>(null)

  const load = async () => {
    setLoading(true)
    const res = isDealer
      ? await supabase.rpc('my_price_list')
      : await supabase.from('price_items').select('*').eq('active', true).order('model').order('sort_order')
    if (res.error) alert(`${t('가격표 조회 실패')}: ${res.error.message}`)
    const rows = (res.data || []) as Item[]
    setItems(rows)
    setModel(m => m || rows[0]?.model || '')
    setLoading(false)
  }
  useEffect(() => { load() }, [isDealer]) // eslint-disable-line react-hooks/exhaustive-deps

  const models = useMemo(() => Array.from(new Set(items.map(i => i.model))), [items])
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return items.filter(i => i.model === model && (!s || `${i.order_code} ${i.parts_name}`.toLowerCase().includes(s)))
  }, [items, model, q])
  const grade = isDealer ? (items[0]?.grade || '') : ''

  // 사진 바꾸기 (본사)
  const pickPhoto = (it: Item) => { target.current = it; fileRef.current?.click() }
  const onPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]; const it = target.current
    e.target.value = ''
    if (!f || !it?.id) return
    if (!f.type.startsWith('image/')) return alert(t('이미지 파일만 올릴 수 있습니다.'))
    setBusy(it.order_code)
    try {
      const ext = (f.name.split('.').pop() || 'jpg').toLowerCase()
      const path = `${it.model}/${it.order_code}_${Date.now()}.${ext}`
      const up = await supabase.storage.from(BUCKET).upload(path, f, { upsert: true, contentType: f.type })
      if (up.error) throw up.error
      const url = supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl
      const { data: { user } } = await supabase.auth.getUser()
      const { error } = await supabase.from('price_items').update({ photo_url: url, updated_at: new Date().toISOString(), updated_by: user?.id }).eq('id', it.id)
      if (error) throw error
      setItems(list => list.map(x => x.id === it.id ? { ...x, photo_url: url } : x))
    } catch (err) {
      alert(`${t('사진 변경 실패')}: ${err instanceof Error ? err.message : String(err)}`)
    } finally { setBusy(null) }
  }

  const exportExcel = () => {
    const rows = shown.map(i => isDealer
      ? { 'Order Code': i.order_code, 'Parts Name': i.parts_name, Section: i.section, 'Replacement Cycle': i.cycle, "Q'ty": i.unit, 'Unit Price (USD)': i.set_with && i.price == null ? `Set with ${i.set_with}` : i.price, Description: i.description }
      : { 'Order Code': i.order_code, 'Parts Name': i.parts_name, Section: i.section, 'Replacement Cycle': i.cycle, "Q'ty": i.unit, Exclusive: i.price_exclusive, Authorized: i.price_authorized, 'Business Partner': i.price_partner, Branch: i.price_branch, Description: i.description })
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), model || 'Price List')
    XLSX.writeFile(wb, `[MEKICS] ${model} Spare Parts Price List.xlsx`)
  }

  // PDF: 인쇄용 새 창을 열고 '인쇄 → PDF로 저장' (사진 포함, 등급 1개 기준)
  const [pdfGrade, setPdfGrade] = useState<'exclusive' | 'non_exclusive' | 'partner' | 'branch'>('exclusive')
  const exportPdf = () => {
    const g = isDealer ? grade : pdfGrade
    const priceOf = (i: Item) => isDealer ? i.price : g === 'exclusive' ? i.price_exclusive : g === 'non_exclusive' ? i.price_authorized : g === 'partner' ? i.price_partner : i.price_branch
    const esc = (v: unknown) => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string)).replace(/\n/g, '<br/>')
    const abs = (u: string | null) => { const src = photoSrc(u); return !src ? '' : /^https?:/.test(src) ? src : `${window.location.origin}${src}` }
    const today = new Date().toISOString().slice(0, 10)
    let body = ''
    shown.forEach((i, idx) => {
      if (i.section && (idx === 0 || shown[idx - 1].section !== i.section)) body += `<tr class="sec"><td colspan="7">${esc(i.section)}</td></tr>`
      const p = priceOf(i)
      const priceTxt = i.set_with && p == null ? `Set with ${esc(i.set_with)}` : p == null ? '-' : `$ ${Number(p).toLocaleString(undefined, { maximumFractionDigits: 2 })}`
      body += `<tr><td class="code">${esc(i.order_code)}</td><td>${esc(i.parts_name)}</td><td class="sm">${esc(i.cycle || '-')}</td><td class="c">${esc(i.unit || '-')}</td><td class="r b">${priceTxt}</td><td class="pic">${i.photo_url ? `<img src="${abs(i.photo_url)}"/>` : ''}</td><td class="sm">${esc(i.description)}</td></tr>`
    })
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>[MEKICS] ${esc(model)} Spare Parts Price List - ${esc(GRADE_LABEL[g] || g)}</title>
<style>
@page { size: A4 landscape; margin: 12mm }
body { font-family: Arial, 'Malgun Gothic', sans-serif; color:#1e293b; font-size: 11px }
.head { display:flex; justify-content:space-between; align-items:flex-end; border-bottom:3px solid #1e3a8a; padding-bottom:8px; margin-bottom:10px }
.head img { height:34px } h1 { font-size:18px; margin:0 } .meta { text-align:right; font-size:11px; color:#475569 }
.grade { display:inline-block; background:#1e3a8a; color:#fff; padding:3px 10px; border-radius:4px; font-weight:bold; margin-bottom:4px }
table { width:100%; border-collapse:collapse } th { background:#1e3a8a; color:#fff; padding:6px; font-size:11px; border:1px solid #1e3a8a }
td { border:1px solid #cbd5e1; padding:5px 6px; vertical-align:middle } tr { page-break-inside: avoid }
tr.sec td { background:#e2e8f0; font-weight:bold; font-size:11px; letter-spacing:.3px }
.code { font-family: Consolas, monospace; font-weight:bold; color:#1d4ed8; white-space:nowrap } .sm { font-size:10px; color:#475569 }
.c { text-align:center; white-space:nowrap } .r { text-align:right; white-space:nowrap } .b { font-weight:bold }
.pic { width:90px; text-align:center } .pic img { max-width:84px; max-height:64px }
.foot { margin-top:8px; font-size:10px; color:#64748b }
</style></head><body>
<div class="head"><div><img src="${window.location.origin}${BASE}/report-logo.png" onerror="this.style.display='none'"/><h1>${esc(model)} Spare Parts Price List &amp; Photo</h1></div>
<div class="meta"><div class="grade">${esc(GRADE_LABEL[g] || g)}</div><div>Issued: ${today}</div><div>MEKICS Co., Ltd.</div></div></div>
<table><thead><tr><th>Order Code</th><th>Parts Name</th><th>Replacement Cycle</th><th>Q'ty</th><th>Unit Price (USD)</th><th>Picture</th><th>Description</th></tr></thead><tbody>${body}</tbody></table>
<div class="foot">Prices are subject to change without notice.</div>
<script>window.onload=function(){setTimeout(function(){window.print()},400)}</script>
</body></html>`
    const w = window.open('', '_blank')
    if (!w) return alert(t('팝업이 차단되었습니다. 팝업을 허용해 주세요.'))
    w.document.open(); w.document.write(html); w.document.close()
  }

  const priceCell = (v: number | null | undefined, it: Item) => it.set_with && v == null
    ? <span className="text-xs text-slate-400">{t('세트')} ({it.set_with})</span>
    : <span className="font-black text-slate-800">{money(v)}</span>

  return (
    <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 animate-fade-in">
      <input type="file" accept="image/*" ref={fileRef} onChange={onPhoto} className="hidden" />
      <div className="flex flex-wrap justify-between items-center gap-3 mb-5">
        <div className="flex items-center gap-3">
          <h3 className="text-xl font-black text-slate-800">{t('💲 부품 가격표')}</h3>
          {isDealer && grade && <span className="text-xs bg-blue-50 text-blue-700 px-3 py-1.5 rounded-lg font-bold border border-blue-100">{GRADE_LABEL[grade] || grade}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex bg-slate-100 p-1 rounded-xl">
            {models.map(m => (
              <button key={m} onClick={() => setModel(m)} className={`px-4 py-1.5 rounded-lg text-sm font-bold transition ${model === m ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}>{m}</button>
            ))}
          </div>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder={t('🔍 품번 / 품명 검색')} className="border border-slate-300 rounded-xl px-3 py-2 text-sm w-56" />
          <button onClick={exportExcel} disabled={!shown.length} className="bg-slate-800 hover:bg-slate-900 disabled:opacity-40 text-white text-sm font-bold px-4 py-2 rounded-xl">{t('📄 엑셀')}</button>
          <div className="flex items-center gap-1 border border-rose-200 bg-rose-50 rounded-xl p-1">
            {!isDealer && (
              <select value={pdfGrade} onChange={e => setPdfGrade(e.target.value as typeof pdfGrade)} className="bg-white border border-rose-200 rounded-lg px-2 py-1.5 text-xs font-bold">
                {(['exclusive', 'non_exclusive', 'partner', 'branch'] as const).map(g => <option key={g} value={g}>{GRADE_LABEL[g]}</option>)}
              </select>
            )}
            <button onClick={exportPdf} disabled={!shown.length} className="bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white text-sm font-bold px-4 py-1.5 rounded-lg">{t('📕 PDF')}</button>
          </div>
        </div>
      </div>

      {loading ? <p className="text-sm text-slate-400 py-10 text-center">{t('조회 중...')}</p>
        : !items.length ? <p className="text-sm text-slate-400 py-10 text-center">{isDealer ? t('등록된 가격표가 없습니다. 본사에 문의해 주세요.') : t('등록된 가격표가 없습니다.')}</p>
        : (
          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-100 text-slate-700">
                <tr>
                  <th className="p-3 w-28">{t('사진')}</th><th className="p-3">Order Code</th><th className="p-3">Parts Name</th><th className="p-3">Replacement Cycle</th><th className="p-3">{"Q'ty"}</th>
                  {isDealer ? <th className="p-3 text-right">Unit Price (USD)</th> : <>
                    <th className="p-3 text-right">Exclusive</th><th className="p-3 text-right">Authorized</th><th className="p-3 text-right">Business Partner</th><th className="p-3 text-right">Branch</th>
                  </>}
                  <th className="p-3">Description</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((it, idx) => (
                  <Fragment key={it.order_code}>
                    {(idx === 0 || shown[idx - 1].section !== it.section) && it.section && (
                      <tr className="bg-slate-50"><td colSpan={isDealer ? 7 : 10} className="px-3 py-2 text-xs font-black text-slate-500 uppercase tracking-wide">{it.section}</td></tr>
                    )}
                    <tr className="border-t border-slate-100 align-middle">
                      <td className="p-2">
                        <div className="relative w-24 h-20 bg-slate-50 rounded-lg border border-slate-100 flex items-center justify-center overflow-hidden group">
                          {it.photo_url
                            ? <img src={photoSrc(it.photo_url)} alt={it.order_code} loading="lazy" onClick={() => setZoom(it)} className="max-w-full max-h-full object-contain cursor-zoom-in" />
                            : <span className="text-[10px] text-slate-400">No photo</span>}
                          {canEdit && !isDealer && (
                            <button onClick={() => pickPhoto(it)} disabled={busy === it.order_code} className="absolute bottom-0 inset-x-0 bg-black/60 text-white text-[10px] font-bold py-0.5 opacity-0 group-hover:opacity-100 transition">
                              {busy === it.order_code ? t('저장 중...') : t('사진 변경')}
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="p-3 font-mono font-bold text-blue-700 whitespace-nowrap">{it.order_code}</td>
                      <td className="p-3 font-medium text-slate-800">{it.parts_name}</td>
                      <td className="p-3 text-xs text-slate-600 whitespace-pre-line">{it.cycle || '-'}</td>
                      <td className="p-3 text-xs whitespace-nowrap">{it.unit || '-'}</td>
                      {isDealer ? <td className="p-3 text-right whitespace-nowrap">{priceCell(it.price, it)}</td> : <>
                        <td className="p-3 text-right whitespace-nowrap">{priceCell(it.price_exclusive, it)}</td>
                        <td className="p-3 text-right whitespace-nowrap">{priceCell(it.price_authorized, it)}</td>
                        <td className="p-3 text-right whitespace-nowrap">{priceCell(it.price_partner, it)}</td>
                        <td className="p-3 text-right whitespace-nowrap text-slate-400">{it.price_branch == null ? '-' : money(it.price_branch)}</td>
                      </>}
                      <td className="p-3 text-xs text-slate-500 whitespace-pre-line max-w-[260px]">{it.description || ''}</td>
                    </tr>
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}

      {zoom && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-6" onClick={() => setZoom(null)}>
          <div className="bg-white rounded-2xl p-4 max-w-3xl w-full" onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-center mb-3">
              <p className="font-black text-slate-800"><span className="font-mono text-blue-700 mr-2">{zoom.order_code}</span>{zoom.parts_name}</p>
              <button onClick={() => setZoom(null)} className="text-slate-400 hover:text-slate-800 text-xl font-bold px-2">×</button>
            </div>
            <img src={photoSrc(zoom.photo_url)} alt={zoom.order_code} className="w-full max-h-[70vh] object-contain rounded-lg bg-slate-50" />
          </div>
        </div>
      )}
    </div>
  )
}
