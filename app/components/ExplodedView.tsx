'use client'

import { useEffect, useRef, useState } from 'react'
import { useLang } from '@/app/lib/i18n'
import { supabase } from '@/app/lib/supabase'

// 🧩 3D Exploded View: 제품 → 구성품(모니터/카트/본체/도킹스테이션) → 3D 분해도
//  · 3D 파일: 비공개 저장소 exploded-models 의 {제품}/{구성품}.json (올리기는 관리자만)
//  · 제품이나 구성품을 추가할 때는 아래 목록에만 추가
const PRODUCTS = [
  { key: 'MV50', units: [
    { key: 'monitor', label: '모니터' }, { key: 'cart', label: '카트' }, { key: 'body', label: '본체' }, { key: 'docking', label: '도킹스테이션' },
  ] },
] as const
const BUCKET = 'exploded-models'
type Pkg = { meta: { parts: unknown[]; items: unknown[]; geo: unknown[] }; geo: string }
type Handle = { setLang: (l: string) => void; destroy: () => void }

export function ExplodedView({ isAdmin }: { isAdmin: boolean }) {
  const { t, lang } = useLang()
  const [product, setProduct] = useState<string>(PRODUCTS[0].key)
  const [unit, setUnit] = useState<string>('monitor')
  const [files, setFiles] = useState<string[] | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [version, setVersion] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const handle = useRef<Handle | null>(null)
  const langRef = useRef(lang)

  const units = PRODUCTS.find(p => p.key === product)!.units
  const unitLabel = t(units.find(u => u.key === unit)?.label || '')
  const ready = !!files?.includes(`${unit}.json`)
  const path = `${product}/${unit}.json`

  useEffect(() => {
    let alive = true
    supabase.storage.from(BUCKET).list(product).then(({ data, error: e }) => {
      if (!alive) return
      if (e) setError(e.message)
      setFiles((data || []).map(f => f.name))
    })
    return () => { alive = false }
  }, [product, version])

  useEffect(() => {
    if (!ready) return
    let alive = true
    const modelKey = `${product}/${unit}`
    const open = async () => {
      setLoading(true)
      setError('')
      try {
        const [file, parts, viewer] = await Promise.all([
          supabase.storage.from(BUCKET).download(`${modelKey}.json`),
          supabase.from('exploded_parts').select('*').eq('model_key', modelKey),
          import('@/app/lib/explodedViewer'),
        ])
        if (file.error) throw file.error
        if (parts.error) throw parts.error
        const pkg = JSON.parse(await file.data.text()) as Pkg
        if (!alive || !box.current) return
        handle.current = viewer.mountViewer(box.current, {
          pkg, rows: parts.data || [], title: `${product} ${t(units.find(u => u.key === unit)?.label || '')}`, lang: langRef.current, canEdit: isAdmin,
          save: async (rows: Record<string, string | null>[]) => {
            const { data, error: e } = await supabase.from('exploded_parts')
              .upsert(rows.map(r => ({ ...r, model_key: modelKey, updated_at: new Date().toISOString() })), { onConflict: 'model_key,cad_name' }).select('id')
            return e ? e.message : data?.length === rows.length ? '' : t('저장 권한이 없습니다.')
          },
        })
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e))
      } finally {
        if (alive) setLoading(false)
      }
    }
    open()
    return () => { alive = false; handle.current?.destroy(); handle.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, product, unit, version, isAdmin])

  useEffect(() => { langRef.current = lang; handle.current?.setLang(lang) }, [lang])

  // 관리자: 3D 모델 파일 올리기 / 교체
  const upload = async (f: File) => {
    setBusy(true)
    try {
      const p = JSON.parse(await f.text()) as Partial<Pkg> & { model?: string }
      if (!p.meta?.parts?.length || !p.meta.items || !p.meta.geo || !p.geo) throw new Error(t('3D 모델 파일이 아닙니다.'))
      if (p.model && p.model !== `${product}/${unit}`) throw new Error(`${t('다른 구성품의 3D 모델 파일입니다.')} (${p.model})`)
      const { error: e } = await supabase.storage.from(BUCKET).upload(path, new Blob([JSON.stringify(p)], { type: 'application/json' }), { upsert: true, cacheControl: '0', contentType: 'application/json' })
      if (e) throw e
      setVersion(Date.now())
    } catch (e) {
      alert(`${t('올리지 못했습니다.')}\n${e instanceof SyntaxError ? t('3D 모델 파일이 아닙니다.') : e instanceof Error ? e.message : String(e)}`)
    } finally {
      setBusy(false)
    }
  }
  const uploadButton = isAdmin && files && (
    <label className={`inline-block px-4 py-2 rounded-xl text-sm font-bold border cursor-pointer transition ${ready ? 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50' : 'bg-blue-600 text-white border-blue-600 hover:bg-blue-700'} ${busy ? 'opacity-50 pointer-events-none' : ''}`}>
      {busy ? t('올리는 중...') : ready ? t('3D 파일 교체') : t('3D 파일 올리기')}
      <input type="file" accept=".json" className="hidden" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload(f) }} />
    </label>
  )

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="flex gap-2">
          {PRODUCTS.map(p => (
            <button key={p.key} type="button" aria-pressed={product === p.key} onClick={() => { setProduct(p.key); setUnit(p.units[0].key) }}
              className={`px-5 py-2 rounded-xl font-black border transition ${product === p.key ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}>{p.key}</button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {units.map(u => (
            <button key={u.key} type="button" aria-pressed={unit === u.key} onClick={() => { setUnit(u.key); setError('') }}
              className={`px-4 py-2 rounded-xl text-sm font-bold border transition ${unit === u.key ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}>
              {t(u.label)}{files && !files.includes(`${u.key}.json`) && <span className={`ml-2 text-xs font-medium ${unit === u.key ? 'text-blue-100' : 'text-slate-500'}`}>{t('준비 중')}</span>}
            </button>
          ))}
        </div>
        {ready && <div className="ml-auto">{uploadButton}</div>}
      </div>
      {error && <p className="bg-rose-50 border border-rose-200 text-rose-700 rounded-xl px-4 py-3 text-sm font-bold">{t('3D 모델을 열지 못했습니다.')} {error}</p>}
      {(files === null || loading) && <p className="text-sm text-slate-500">{t('3D 모델을 불러오는 중...')}</p>}
      {files && !ready && (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-4">
          <p className="font-bold text-slate-700">{product} {unitLabel}: {t('3D 분해도를 준비하고 있습니다.')}</p>
          {uploadButton}
        </div>
      )}
      <div ref={box} hidden={!ready} className="md:h-[calc(100vh-190px)] md:min-h-[560px]" />
    </div>
  )
}
