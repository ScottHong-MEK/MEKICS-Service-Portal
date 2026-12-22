'use client'

// 💲 부품 가격표
//  흐름: 제품 카드 → (본사) 가격 종류 선택 또는 거래처 선택 → 전체 화면 미리보기(= PDF) → 인쇄 / 엑셀
//  - 대리점: 카드를 누르면 자기 가격표(등급가, 특별가, 통화 반영)가 바로 열림 (my_price_list)
//  - 본사 관리 모드: 등급별 가격 수정, 사진 변경, 품번 클릭 → 품번 카드(현재가 + 변경 이력)
//  - 유로 = 달러 × eur_rate (price_settings, 2026-12-22 부터 1.0 = 달러와 같은 숫자), 거래처 특별가(price_special)는 해당 품목만 덮어씀

import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import * as XLSX from 'xlsx'
import { supabase } from '../lib/supabase'
import { useLang } from '../lib/i18n'

const BUCKET = 'part-photos'
const BASE = '/MEKICS-Service-Portal'

type Item = {
  id?: number; model: string; section: string | null; order_code: string; parts_name: string | null; cycle: string | null; unit: string | null
  description: string | null; set_with: string | null; sort_order: number | null; photo_url: string | null; active?: boolean; updated_at?: string
  price_exclusive?: number | null; price_authorized?: number | null; price_partner?: number | null; price_branch?: number | null
  price?: number | null; currency?: string | null; grade?: string | null; special?: boolean | null
}
type Grade = 'exclusive' | 'non_exclusive' | 'partner' | 'branch'
type DealerLite = { code: string; name: string; grade: string | null; price_currency: string | null; country: string | null }
type Hist = { id: number; field: string; old_value: string | null; new_value: string | null; changed_by: string | null; changed_at: string; note: string | null }

const GRADES: Grade[] = ['exclusive', 'non_exclusive', 'partner', 'branch']
const GRADE_LABEL: Record<string, string> = { exclusive: 'Exclusive Distributor', non_exclusive: 'Authorized Distributor', partner: 'Business Partner', branch: 'Branch' }
const GRADE_COL: Record<Grade, keyof Item> = { exclusive: 'price_exclusive', non_exclusive: 'price_authorized', partner: 'price_partner', branch: 'price_branch' }
const FIELD_LABEL: Record<string, string> = { created: '최초 등록', price_exclusive: 'Exclusive', price_authorized: 'Authorized', price_partner: 'Business Partner', price_branch: 'Branch', photo_url: '사진', parts_name: '품명', unit: '단위', active: '사용 여부' }
const photoSrc = (u: string | null | undefined) => !u ? '' : /^https?:/.test(u) ? u : `${BASE}/${u.replace(/^\//, '')}`
const fmt = (v: number | null | undefined, cur = 'USD') => v === null || v === undefined ? '-' : `${cur === 'EUR' ? '€' : '$'} ${Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 })}`
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string)).replace(/\n/g, '<br/>')


// 큰 사진은 올리기 전에 줄임 (긴 변 1600px, JPEG, 투명 배경은 흰색)
const shrinkImage = (f: File, max = 1600): Promise<Blob> => new Promise((resolve) => {
  const img = new Image()
  img.onload = () => {
    const r = Math.min(1, max / Math.max(img.width, img.height))
    const c = document.createElement('canvas'); c.width = Math.round(img.width * r); c.height = Math.round(img.height * r)
    const ctx = c.getContext('2d')!; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height)
    c.toBlob(b => resolve(b || f), 'image/jpeg', 0.88)
    URL.revokeObjectURL(img.src)
  }
  img.onerror = () => resolve(f)
  img.src = URL.createObjectURL(f)
})

export function PriceListTab({ isDealer, canEdit }: { isDealer: boolean; canEdit: boolean }) {
  const { t } = useLang()
  const [items, setItems] = useState<Item[]>([])
  const [covers, setCovers] = useState<Record<string, string | null>>({})
  const [eurRate, setEurRate] = useState(1)
  const [dealerList, setDealerList] = useState<DealerLite[]>([])
  const [userNames, setUserNames] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [model, setModel] = useState<string | null>(null)
  const [manage, setManage] = useState(false)
  const [grade, setGrade] = useState<Grade>('exclusive')
  const [currency, setCurrency] = useState<'USD' | 'EUR'>('USD')
  const [dealerCode, setDealerCode] = useState('')
  const [dealerQ, setDealerQ] = useState('')
  const [special, setSpecial] = useState<Record<string, number>>({})
  const [preview, setPreview] = useState(false)
  const [q, setQ] = useState('')
  const [zoom, setZoom] = useState<Item | null>(null)
  const [card, setCard] = useState<Item | null>(null)
  const [hist, setHist] = useState<Hist[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const photoTarget = useRef<{ kind: 'item' | 'cover'; item?: Item; model?: string } | null>(null)

  const load = async () => {
    setLoading(true)
    if (isDealer) {
      const { data, error } = await supabase.rpc('my_price_list')
      if (error) alert(`${t('가격표 조회 실패')}: ${error.message}`)
      setItems((data || []) as Item[])
    } else {
      const [it, pm, st, dl, pf] = await Promise.all([
        supabase.from('price_items').select('*').order('model').order('sort_order'),
        supabase.from('price_models').select('*'),
        supabase.from('price_settings').select('*').eq('key', 'eur_rate').maybeSingle(),
        supabase.from('dealers').select('code, name, grade, price_currency, country').not('grade', 'is', null).order('name'),
        supabase.from('profiles').select('user_id, full_name, name_en'),
      ])
      if (it.error) alert(`${t('가격표 조회 실패')}: ${it.error.message}`)
      setItems((it.data || []) as Item[])
      setCovers(Object.fromEntries((pm.data || []).map((m: { model: string; cover_url: string | null }) => [m.model, m.cover_url])))
      if (st.data?.value) setEurRate(Number(st.data.value) || 1)
      setDealerList((dl.data || []) as DealerLite[])
      setUserNames(Object.fromEntries((pf.data || []).map((p: { user_id: string; full_name: string | null; name_en: string | null }) => [p.user_id, p.full_name || p.name_en || ''])))
    }
    setLoading(false)
  }
  useEffect(() => { load() }, [isDealer]) // eslint-disable-line react-hooks/exhaustive-deps

  const models = useMemo(() => {
    const m: Record<string, { n: number; updated: string; photo: string | null }> = {}
    items.filter(i => i.active !== false).forEach(i => {
      const x = m[i.model] || { n: 0, updated: '', photo: null }
      x.n++; if ((i.updated_at || '') > x.updated) x.updated = i.updated_at || ''
      if (!x.photo && i.photo_url) x.photo = i.photo_url
      m[i.model] = x
    })
    return Object.entries(m)
  }, [items])

  const modelItems = useMemo(() => items.filter(i => i.model === model && (manage || i.active !== false)), [items, model, manage])
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return modelItems.filter(i => !s || `${i.order_code} ${i.parts_name}`.toLowerCase().includes(s))
  }, [modelItems, q])

  // 거래처 선택 → 등급·통화·특별가 자동 적용
  const pickDealer = async (code: string) => {
    setDealerCode(code)
    const d = dealerList.find(x => x.code === code)
    if (d?.grade && GRADES.includes(d.grade as Grade)) setGrade(d.grade as Grade)
    setCurrency(d?.price_currency === 'EUR' ? 'EUR' : 'USD')
    if (!code || !model) { setSpecial({}); return }
    const { data } = await supabase.from('price_special').select('order_code, price_usd').eq('dealer_code', code).eq('model', model)
    setSpecial(Object.fromEntries((data || []).map((s: { order_code: string; price_usd: number }) => [s.order_code, Number(s.price_usd)])))
  }

  const cur = isDealer ? (items[0]?.currency || 'USD') : currency
  const priceOf = (i: Item): number | null => {
    if (isDealer) return i.price ?? null
    const usd = special[i.order_code] ?? (i[GRADE_COL[grade]] as number | null | undefined)
    if (usd === null || usd === undefined) return null
    return currency === 'EUR' ? Math.round(Number(usd) * eurRate * 100) / 100 : Number(usd)
  }
  const isSpecial = (i: Item) => isDealer ? !!i.special : special[i.order_code] !== undefined
  const priceText = (i: Item) => { const p = priceOf(i); return i.set_with && p == null ? `Set with ${i.set_with}` : fmt(p, cur) }
  const titleGrade = isDealer ? GRADE_LABEL[items[0]?.grade || ''] || '' : dealerCode ? (dealerList.find(d => d.code === dealerCode)?.name || dealerCode) : GRADE_LABEL[grade]

  // 사진 업로드 (품목 / 모델 대표 사진)
  const pickPhoto = (target: { kind: 'item' | 'cover'; item?: Item; model?: string }) => { photoTarget.current = target; fileRef.current?.click() }
  const onPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]; const tg = photoTarget.current
    e.target.value = ''
    if (!f || !tg) return
    if (!f.type.startsWith('image/')) return alert(t('이미지 파일만 올릴 수 있습니다.'))
    const key = tg.kind === 'item' ? tg.item!.order_code : `cover-${tg.model}`
    setBusy(key)
    try {
      const blob = await shrinkImage(f)
      const ext = blob.type === 'image/jpeg' ? 'jpg' : (f.name.split('.').pop() || 'jpg').toLowerCase()
      const stamp = new Date().getTime()
      const path = tg.kind === 'item' ? `${tg.item!.model}/${tg.item!.order_code}_${stamp}.${ext}` : `_covers/${tg.model}_${stamp}.${ext}`
      const up = await supabase.storage.from(BUCKET).upload(path, blob, { upsert: true, contentType: blob.type || f.type })
      if (up.error) throw up.error
      const url = supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl
      if (tg.kind === 'item') {
        const { error } = await supabase.from('price_items').update({ photo_url: url, updated_at: new Date().toISOString() }).eq('id', tg.item!.id)
        if (error) throw error
        setItems(list => list.map(x => x.id === tg.item!.id ? { ...x, photo_url: url } : x))
        if (card && card.id === tg.item!.id) { setCard({ ...card, photo_url: url }); loadHist(card) }
      } else {
        const { error } = await supabase.from('price_models').upsert({ model: tg.model, cover_url: url })
        if (error) throw error
        setCovers(c => ({ ...c, [tg.model!]: url }))
      }
    } catch (err) {
      alert(`${t('사진 변경 실패')}: ${err instanceof Error ? err.message : String(err)}`)
    } finally { setBusy(null) }
  }

  // 관리 모드: 가격 수정 (변경 이력은 DB에서 자동 기록)
  const savePrice = async (it: Item, col: keyof Item, raw: string) => {
    const v = raw.trim() === '' ? null : Number(raw.replace(/[^0-9.]/g, ''))
    if (v !== null && isNaN(v)) return
    if ((it[col] ?? null) === v) return
    const { error } = await supabase.from('price_items').update({ [col]: v, updated_at: new Date().toISOString() }).eq('id', it.id)
    if (error) return alert(error.message)
    setItems(list => list.map(x => x.id === it.id ? { ...x, [col]: v } : x))
  }

  const loadHist = async (it: Item) => {
    const { data } = await supabase.from('price_history').select('*').eq('model', it.model).eq('order_code', it.order_code).order('changed_at', { ascending: false })
    setHist((data || []) as Hist[])
  }
  const openCard = (it: Item) => { if (isDealer) { setZoom(it); return } setCard(it); setHist([]); loadHist(it) }

  const exportExcel = () => {
    const rows = shown.map(i => ({ 'Order Code': i.order_code, 'Parts Name': i.parts_name, Section: i.section, 'Replacement Cycle': i.cycle, "Q'ty": i.unit, [`Unit Price (${cur})`]: i.set_with && priceOf(i) == null ? `Set with ${i.set_with}` : priceOf(i), Description: i.description }))
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), (model || 'Price List').slice(0, 30))
    XLSX.writeFile(wb, `[MEKICS] ${model} Spare Parts Price List - ${titleGrade} (${cur}).xlsx`)
  }

  const printPdf = () => {
    const abs = (u: string | null) => { const s = photoSrc(u); return !s ? '' : /^https?:/.test(s) ? s : `${window.location.origin}${s}` }
    let body = ''
    shown.forEach((i, idx) => {
      if (i.section && (idx === 0 || shown[idx - 1].section !== i.section)) body += `<tr class="sec"><td colspan="7">${esc(i.section)}</td></tr>`
      body += `<tr><td class="code">${esc(i.order_code)}</td><td>${esc(i.parts_name)}</td><td class="sm">${esc(i.cycle || '-')}</td><td class="c">${esc(i.unit || '-')}</td><td class="r b">${esc(priceText(i))}</td><td class="pic">${i.photo_url ? `<img src="${abs(i.photo_url)}"/>` : ''}</td><td class="sm">${esc(i.description)}</td></tr>`
    })
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>[MEKICS] ${esc(model)} Spare Parts Price List - ${esc(titleGrade)} (${cur})</title>
<style>@page{size:A4 landscape;margin:12mm}body{font-family:Arial,'Malgun Gothic',sans-serif;color:#1e293b;font-size:11px}
.head{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:3px solid #1e3a8a;padding-bottom:8px;margin-bottom:10px}.head img{height:34px}h1{font-size:18px;margin:0}
.meta{text-align:right;font-size:11px;color:#475569}.grade{display:inline-block;background:#1e3a8a;color:#fff;padding:3px 10px;border-radius:4px;font-weight:bold;margin-bottom:4px}
table{width:100%;border-collapse:collapse}th{background:#1e3a8a;color:#fff;padding:6px;font-size:11px;border:1px solid #1e3a8a}td{border:1px solid #cbd5e1;padding:5px 6px;vertical-align:middle}tr{page-break-inside:avoid}
tr.sec td{background:#e2e8f0;font-weight:bold}.code{font-family:Consolas,monospace;font-weight:bold;color:#1d4ed8;white-space:nowrap}.sm{font-size:10px;color:#475569}.c{text-align:center;white-space:nowrap}.r{text-align:right;white-space:nowrap}.b{font-weight:bold}
.pic{width:90px;text-align:center}.pic img{max-width:84px;max-height:64px}.foot{margin-top:8px;font-size:10px;color:#64748b}</style></head><body>
<div class="head"><div><img src="${window.location.origin}${BASE}/report-logo.png" onerror="this.style.display='none'"/><h1>${esc(model)} Spare Parts Price List &amp; Photo</h1></div>
<div class="meta"><div class="grade">${esc(titleGrade)}</div><div>Currency: ${cur}</div><div>Issued: ${new Date().toISOString().slice(0, 10)}</div><div>MEKICS Co., Ltd.</div></div></div>
<table><thead><tr><th>Order Code</th><th>Parts Name</th><th>Replacement Cycle</th><th>Q'ty</th><th>Unit Price (${cur})</th><th>Picture</th><th>Description</th></tr></thead><tbody>${body}</tbody></table>
<div class="foot">Prices are subject to change without notice.</div><script>window.onload=function(){setTimeout(function(){window.print()},400)}</script></body></html>`
    const w = window.open('', '_blank')
    if (!w) return alert(t('팝업이 차단되었습니다. 팝업을 허용해 주세요.'))
    w.document.open(); w.document.write(html); w.document.close()
  }

  const dealersFiltered = dealerList.filter(d => !dealerQ || `${d.name} ${d.code} ${d.country || ''}`.toLowerCase().includes(dealerQ.toLowerCase())).slice(0, 50)
  const thumb = (it: Item, size = 'w-12 h-10') => (
    <div className={`${size} bg-slate-50 rounded border border-slate-100 flex items-center justify-center overflow-hidden shrink-0`}>
      {it.photo_url ? <img src={photoSrc(it.photo_url)} alt="" loading="lazy" onClick={() => setZoom(it)} className="max-w-full max-h-full object-contain cursor-zoom-in" /> : <span className="text-[9px] text-slate-300">-</span>}
    </div>
  )
  const closePreview = () => { setPreview(false); if (isDealer) setModel(null) }

  return (
    <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 animate-fade-in">
      <input type="file" accept="image/*" ref={fileRef} onChange={onPhoto} className="hidden" />

      {/* ① 제품 카드 */}
      {(!model || (isDealer && preview)) && (
        <>
          <div className="mb-5">
            <h3 className="text-xl font-black text-slate-800">{t('💲 부품 가격표')}</h3>
            <p className="text-xs text-slate-500 mt-1">{isDealer ? t('제품을 선택하면 가격표가 열립니다.') : t('제품을 선택한 뒤 가격 종류(등급) 또는 거래처를 고르면 가격표를 보고 인쇄할 수 있습니다.')}</p>
          </div>
          {loading ? <p className="text-sm text-slate-400 py-10 text-center">{t('조회 중...')}</p>
            : !models.length ? <p className="text-sm text-slate-400 py-10 text-center">{isDealer ? t('등록된 가격표가 없습니다. 본사에 문의해 주세요.') : t('등록된 가격표가 없습니다.')}</p>
            : (
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4">
                {models.map(([m, info]) => (
                  <div key={m} className="group relative border border-slate-200 rounded-2xl overflow-hidden hover:border-blue-400 hover:shadow-md transition bg-white">
                    <button onClick={() => { setModel(m); setQ(''); setSpecial({}); setDealerCode(''); if (isDealer) setPreview(true) }} className="block w-full text-left">
                      <div className="h-36 bg-slate-50 flex items-center justify-center">
                        {(covers[m] || info.photo) ? <img src={photoSrc(covers[m] || info.photo)} alt={m} className="max-h-32 max-w-[90%] object-contain" /> : <span className="text-4xl">📦</span>}
                      </div>
                      <div className="p-3 border-t border-slate-100">
                        <p className="font-black text-slate-800">{m}</p>
                        <p className="text-xs text-slate-500">{info.n} items{info.updated ? ` · ${info.updated.slice(0, 10)}` : ''}</p>
                      </div>
                    </button>
                    {canEdit && !isDealer && (
                      <button onClick={() => pickPhoto({ kind: 'cover', model: m })} className="absolute top-2 right-2 bg-black/60 text-white text-[10px] font-bold px-2 py-1 rounded opacity-0 group-hover:opacity-100 transition">
                        {busy === `cover-${m}` ? t('저장 중...') : t('대표 사진 변경')}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
        </>
      )}

      {/* ② 모델 선택 후 (본사): 가격 종류 / 거래처 선택, 관리 모드 */}
      {model && !isDealer && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-3">
              <button onClick={() => { setModel(null); setManage(false) }} className="text-sm font-bold text-slate-500 hover:text-slate-800">← {t('제품 목록')}</button>
              <h3 className="text-xl font-black text-slate-800">{model}</h3>
              <span className="text-xs text-slate-500">{modelItems.length} items</span>
            </div>
            {canEdit && (
              <div className="flex bg-slate-100 p-1 rounded-xl text-sm font-bold">
                <button onClick={() => setManage(false)} className={`px-4 py-1.5 rounded-lg ${!manage ? 'bg-white shadow-sm text-blue-700' : 'text-slate-500'}`}>{t('가격표 보기 / 인쇄')}</button>
                <button onClick={() => setManage(true)} className={`px-4 py-1.5 rounded-lg ${manage ? 'bg-white shadow-sm text-blue-700' : 'text-slate-500'}`}>{t('관리 모드')}</button>
              </div>
            )}
          </div>

          {!manage && (
            <div className="grid md:grid-cols-2 gap-4">
              <div className="border border-slate-200 rounded-2xl p-5">
                <p className="font-black text-slate-800 mb-3">① {t('가격 종류로 보기')}</p>
                <div className="grid grid-cols-2 gap-2">
                  {GRADES.map(g => (
                    <button key={g} onClick={() => { setDealerCode(''); setSpecial({}); setGrade(g); setPreview(true) }} className="border border-slate-200 hover:border-blue-500 hover:bg-blue-50 rounded-xl px-3 py-3 text-sm font-bold text-slate-700 text-left">{GRADE_LABEL[g]}</button>
                  ))}
                </div>
                <div className="flex items-center gap-2 mt-3 text-xs">
                  <span className="text-slate-500">{t('통화')}</span>
                  {(['USD', 'EUR'] as const).map(c => <button key={c} onClick={() => setCurrency(c)} className={`px-3 py-1 rounded-lg border font-bold ${currency === c ? 'bg-slate-800 text-white border-slate-800' : 'border-slate-200 text-slate-600'}`}>{c}</button>)}
                  <span className="text-slate-400">EUR = USD × {eurRate}</span>
                </div>
              </div>
              <div className="border border-slate-200 rounded-2xl p-5">
                <p className="font-black text-slate-800 mb-1">② {t('거래처로 보기')}</p>
                <p className="text-xs text-slate-500 mb-3">{t('거래처의 등급 · 통화 · 특별가가 자동으로 적용됩니다.')}</p>
                <input value={dealerQ} onChange={e => setDealerQ(e.target.value)} placeholder={t('🔍 거래처명 / 코드 / 국가')} className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm mb-2" />
                <div className="max-h-48 overflow-y-auto border border-slate-100 rounded-xl divide-y divide-slate-100">
                  {dealersFiltered.length === 0 ? <p className="text-xs text-slate-400 p-3">{t('등급이 지정된 거래처가 없습니다. 거래처 관리에서 등급을 지정해 주세요.')}</p>
                    : dealersFiltered.map(d => (
                      <button key={d.code} onClick={async () => { await pickDealer(d.code); setPreview(true) }} className="w-full text-left px-3 py-2 hover:bg-blue-50 text-sm flex justify-between gap-2">
                        <span className="font-bold text-slate-700 truncate">{d.name} <span className="font-mono text-xs text-slate-400">{d.code}</span></span>
                        <span className="text-xs text-slate-500 whitespace-nowrap">{GRADE_LABEL[d.grade || ''] || d.grade} · {d.price_currency || 'USD'}</span>
                      </button>
                    ))}
                </div>
              </div>
            </div>
          )}

          {manage && (
            <>
              <div className="flex justify-between items-center mb-3 gap-3">
                <p className="text-xs text-slate-500">{t('가격 칸을 고치면 바로 저장되고, 변경 이력이 자동으로 남습니다. 품번을 누르면 품번 카드(이력)가 열립니다.')}</p>
                <input value={q} onChange={e => setQ(e.target.value)} placeholder={t('🔍 품번 / 품명 검색')} className="border border-slate-300 rounded-xl px-3 py-1.5 text-sm w-56" />
              </div>
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100 text-slate-700"><tr>
                    <th className="p-2">{t('사진')}</th><th className="p-2">Order Code</th><th className="p-2">Parts Name</th><th className="p-2">{"Q'ty"}</th>
                    {GRADES.map(g => <th key={g} className="p-2 text-right">{GRADE_LABEL[g].split(' ')[0]} (USD)</th>)}
                  </tr></thead>
                  <tbody>
                    {shown.map((it, idx) => (
                      <Fragment key={it.order_code}>
                        {it.section && (idx === 0 || shown[idx - 1].section !== it.section) && <tr className="bg-slate-50"><td colSpan={8} className="px-2 py-1.5 font-black text-slate-500">{it.section}</td></tr>}
                        <tr className="border-t border-slate-100">
                          <td className="p-1.5"><div className="relative group">{thumb(it)}
                            <button onClick={() => pickPhoto({ kind: 'item', item: it })} className="absolute inset-0 bg-black/55 text-white text-[9px] font-bold rounded opacity-0 group-hover:opacity-100">{busy === it.order_code ? '...' : t('사진 변경')}</button></div></td>
                          <td className="p-2"><button onClick={() => openCard(it)} className="font-mono font-bold text-blue-700 hover:underline whitespace-nowrap">{it.order_code}</button></td>
                          <td className="p-2 text-slate-800">{it.parts_name}</td>
                          <td className="p-2 whitespace-nowrap">{it.unit || '-'}</td>
                          {GRADES.map(g => (
                            <td key={g} className="p-1 text-right">
                              <input defaultValue={(it[GRADE_COL[g]] as number | null) ?? ''} onBlur={e => savePrice(it, GRADE_COL[g], e.target.value)} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                                className="w-20 text-right border border-transparent hover:border-slate-200 focus:border-blue-400 rounded px-1.5 py-1 font-bold text-slate-800" placeholder="-" />
                            </td>
                          ))}
                        </tr>
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}

      {/* ③ 가격표 미리보기 (= PDF) */}
      {preview && model && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-stretch justify-center p-3 md:p-8" onClick={closePreview}>
          <div className="bg-white rounded-2xl w-full max-w-6xl flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-slate-200">
              <div>
                <p className="text-lg font-black text-slate-800">{model} Spare Parts Price List</p>
                <p className="text-xs text-slate-500"><span className="font-bold text-blue-700">{titleGrade}</span> · {cur}{!isDealer && dealerCode && Object.keys(special).length > 0 ? ` · ${t('특별가')} ${Object.keys(special).length}${t('건 적용')}` : ''}</p>
              </div>
              <div className="flex items-center gap-2">
                <input value={q} onChange={e => setQ(e.target.value)} placeholder={t('🔍 품번 / 품명 검색')} className="border border-slate-300 rounded-xl px-3 py-1.5 text-sm w-48" />
                <button onClick={exportExcel} className="bg-slate-800 hover:bg-slate-900 text-white text-sm font-bold px-4 py-1.5 rounded-xl">{t('📄 엑셀')}</button>
                <button onClick={printPdf} className="bg-rose-600 hover:bg-rose-700 text-white text-sm font-bold px-4 py-1.5 rounded-xl">{t('🖨️ 인쇄 / PDF')}</button>
                <button onClick={closePreview} className="text-slate-400 hover:text-slate-800 text-2xl font-bold px-2">×</button>
              </div>
            </div>
            <div className="overflow-y-auto flex-1">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-slate-100 text-slate-700 text-xs z-10"><tr>
                  <th className="p-2.5">Order Code</th><th className="p-2.5">Parts Name</th><th className="p-2.5">Replacement Cycle</th><th className="p-2.5">{"Q'ty"}</th><th className="p-2.5 text-right">Unit Price ({cur})</th><th className="p-2.5">{t('사진')}</th><th className="p-2.5">Description</th>
                </tr></thead>
                <tbody>
                  {shown.map((it, idx) => (
                    <Fragment key={it.order_code}>
                      {it.section && (idx === 0 || shown[idx - 1].section !== it.section) && <tr className="bg-slate-50"><td colSpan={7} className="px-3 py-1.5 text-xs font-black text-slate-500 uppercase tracking-wide">{it.section}</td></tr>}
                      <tr className="border-t border-slate-100">
                        <td className="p-2.5"><button onClick={() => openCard(it)} className="font-mono font-bold text-blue-700 hover:underline whitespace-nowrap">{it.order_code}</button></td>
                        <td className="p-2.5 text-slate-800">{it.parts_name}</td>
                        <td className="p-2.5 text-xs text-slate-500 whitespace-pre-line">{it.cycle || '-'}</td>
                        <td className="p-2.5 text-xs whitespace-nowrap">{it.unit || '-'}</td>
                        <td className="p-2.5 text-right whitespace-nowrap font-black text-slate-800">{priceText(it)}{isSpecial(it) && <span className="ml-1 text-[10px] font-bold text-rose-600">SP</span>}</td>
                        <td className="p-1.5">{thumb(it, 'w-14 h-11')}</td>
                        <td className="p-2.5 text-xs text-slate-500 whitespace-pre-line max-w-[260px]">{it.description || ''}</td>
                      </tr>
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 품번 카드 (본사): 현재가 + 변경 이력 */}
      {card && (
        <div className="fixed inset-0 z-[60] bg-black/60 flex items-center justify-center p-4" onClick={() => setCard(null)}>
          <div className="bg-white rounded-2xl w-full max-w-3xl max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-start px-5 py-4 border-b border-slate-200">
              <div><p className="font-mono font-black text-blue-700 text-lg">{card.order_code}</p><p className="font-bold text-slate-800">{card.parts_name}</p><p className="text-xs text-slate-500">{card.model} · {card.unit || '-'} · {card.cycle?.replace(/\n/g, ' ') || '-'}</p></div>
              <button onClick={() => setCard(null)} className="text-slate-400 hover:text-slate-800 text-2xl font-bold px-2">×</button>
            </div>
            <div className="p-5 grid md:grid-cols-[200px_1fr] gap-5">
              <div>
                <div className="w-full h-40 bg-slate-50 rounded-xl border border-slate-100 flex items-center justify-center overflow-hidden">{card.photo_url ? <img src={photoSrc(card.photo_url)} alt="" className="max-w-full max-h-full object-contain" /> : <span className="text-xs text-slate-400">No photo</span>}</div>
                {canEdit && <button onClick={() => pickPhoto({ kind: 'item', item: card })} className="mt-2 w-full border border-slate-200 rounded-lg text-xs font-bold py-1.5 hover:bg-slate-50">{busy === card.order_code ? t('저장 중...') : t('사진 변경')}</button>}
              </div>
              <div>
                <p className="text-xs font-black text-slate-500 mb-2">{t('현재 가격')}</p>
                <table className="w-full text-sm mb-4"><tbody>
                  {GRADES.map(g => { const v = card[GRADE_COL[g]] as number | null | undefined; return (
                    <tr key={g} className="border-b border-slate-100"><td className="py-1.5 text-slate-600">{GRADE_LABEL[g]}</td><td className="py-1.5 text-right font-black">{fmt(v)}</td><td className="py-1.5 text-right text-xs text-slate-400">{v == null ? '' : fmt(Math.round(v * eurRate * 100) / 100, 'EUR')}</td></tr>) })}
                </tbody></table>
                <p className="text-xs font-black text-slate-500 mb-2">{t('변경 이력')}</p>
                {hist.length === 0 ? <p className="text-xs text-slate-400">{t('이력이 없습니다.')}</p> : (
                  <div className="space-y-1.5">
                    {hist.map(h => (
                      <div key={h.id} className="text-xs bg-slate-50 border border-slate-100 rounded-lg px-3 py-2 flex flex-wrap justify-between gap-2">
                        <span><b className="text-slate-700">{t(FIELD_LABEL[h.field] || h.field)}</b>{' '}
                          {h.field === 'photo_url' ? <span className="text-slate-500">{t('사진 교체')}</span>
                            : h.field === 'created' ? <span className="text-slate-500">{h.note || ''}</span>
                            : <span className="text-slate-600">{h.old_value ?? '-'} → <b className="text-blue-700">{h.new_value ?? '-'}</b></span>}
                        </span>
                        <span className="text-slate-400">{new Date(h.changed_at).toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' }).slice(0, 16)}{h.changed_by && userNames[h.changed_by] ? ` · ${userNames[h.changed_by]}` : ''}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {zoom && (
        <div className="fixed inset-0 z-[70] bg-black/75 flex items-center justify-center p-6" onClick={() => setZoom(null)}>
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
