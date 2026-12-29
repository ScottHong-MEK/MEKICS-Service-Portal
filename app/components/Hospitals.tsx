'use client'

// 🏥 병원 목록 (거래처 관리 안): 이름·지역·별칭 수정, 중복 병원 합치기, 예전에 직접 입력한 병원명 정리
//  - 별칭·지역 수정은 본사 계정, 이름 변경·합치기·정리는 관리자만
import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { fetchAll } from '../lib/fetchAll'
import { useLang } from '../lib/i18n'
import { HospitalPicker, clearHospitalCache, loadHospitals, type HospitalValue } from './HospitalPicker'
import { isSimilar, matchRank, UNKNOWN_HOSPITAL, type Hospital } from '../lib/hospitals'

type CaseRow = { id: string; hospital_id: string | null; hospital_name: string | null; dealer_code: string | null }

export function HospitalsPanel({ isAdmin, dealers, onChanged }: { isAdmin: boolean; dealers: Record<string, string>; onChanged?: () => void }) {
  const { t } = useLang()
  const [rows, setRows] = useState<Hospital[]>([])
  const [cases, setCases] = useState<CaseRow[]>([])
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState('')
  const [edit, setEdit] = useState<{ h: Hospital; name: string; area: string; aliases: string; active: boolean; into: HospitalValue } | null>(null)
  const [busy, setBusy] = useState(false)
  const [targets, setTargets] = useState<Record<string, { v: HospitalValue; dept: string }>>({})

  const load = async () => {
    clearHospitalCache()
    try {
      const [h, c] = await Promise.all([
        loadHospitals(),
        fetchAll<CaseRow>((f, to) => supabase.from('service_cases').select('id, hospital_id, hospital_name, dealer_code').order('id').range(f, to)),
      ])
      setRows(h); setCases(c)
    } catch (e: any) { alert(`${t('불러오기 실패')}: ${e.message}`) }
    setLoading(false)
  }
  useEffect(() => { load() }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  const refresh = async () => { await load(); onChanged?.() }

  const counts = useMemo(() => { const m: Record<string, number> = {}; for (const c of cases) if (c.hospital_id) m[c.hospital_id] = (m[c.hospital_id] || 0) + 1; return m }, [cases])
  const loose = useMemo(() => {
    const m = new Map<string, { n: number; dealers: Set<string> }>()
    for (const c of cases) {
      if (c.hospital_id || c.hospital_name === UNKNOWN_HOSPITAL) continue
      const e = m.get(c.hospital_name || '') || { n: 0, dealers: new Set<string>() }
      e.n++; if (c.dealer_code) e.dealers.add(dealers[c.dealer_code] || c.dealer_code); m.set(c.hospital_name || '', e)
    }
    return [...m].map(([name, e]) => ({ name, ...e })).sort((a, b) => a.name.localeCompare(b.name))
  }, [cases, dealers])
  const list = rows.filter(h => !q.trim() || matchRank(q, [h.name, h.area || '', h.dealer_code || '', ...(h.aliases || [])]) >= 0)

  const save = async () => {
    if (!edit || busy) return
    const name = edit.name.trim()
    if (!name) return alert(t('병원명을 입력해 주세요.'))
    setBusy(true)
    const aliases = [...new Set(edit.aliases.split(/[,\n]/).map(x => x.trim()).filter(x => x && x !== name))]
    if (name !== edit.h.name && !aliases.includes(edit.h.name)) aliases.push(edit.h.name)
    const { error } = await supabase.from('hospitals').update({ name, area: edit.area.trim() || null, aliases, is_active: edit.active, updated_at: new Date().toISOString() }).eq('id', edit.h.id)
    if (!error && name !== edit.h.name) {
      const { error: e2 } = await supabase.from('service_cases').update({ hospital_name: name }).eq('hospital_id', edit.h.id)
      if (e2) alert(`${t('서비스 이력의 병원명 변경 실패')}: ${e2.message}`)
    }
    setBusy(false)
    if (error) return alert(`${t('저장 실패')}: ${error.message}`)
    setEdit(null); refresh()
  }
  const merge = async () => {
    if (!edit?.into.id || busy) return
    if (edit.into.id === edit.h.id) return alert(t('같은 병원입니다.'))
    if (!confirm(`${edit.h.name} → ${edit.into.name}\n\n${t('서비스 이력')} ${counts[edit.h.id] || 0}${t('건')}${t('을 옮기고 왼쪽 병원은 목록에서 삭제합니다. 되돌릴 수 없습니다. 합치시겠습니까?')}`)) return
    setBusy(true)
    const { error } = await supabase.rpc('merge_hospitals', { p_from: edit.h.id, p_to: edit.into.id })
    setBusy(false)
    if (error) return alert(`${t('합치기 실패')}: ${error.message}`)
    setEdit(null); refresh()
  }
  const link = async (name: string, n: number) => {
    const g = targets[name]
    if (!g?.v.name || busy) return
    if (!confirm(`"${name || '-'}" ${n}${t('건')} → ${g.v.name}${g.dept.trim() ? ` (${g.dept.trim()})` : ''}\n\n${t('이 이름으로 저장된 서비스 이력의 병원명을 바꿉니다. 계속하시겠습니까?')}`)) return
    setBusy(true)
    let msg: string | undefined
    if (g.v.id) msg = (await supabase.rpc('link_hospital_name', { p_name: name, p_hospital: g.v.id, p_dept: g.dept.trim() || null, p_alias: name.trim().length > 1 && !g.dept.trim() })).error?.message
    else {   // 병원 미확인
      const ids = cases.filter(c => !c.hospital_id && (c.hospital_name || '') === name).map(c => c.id)
      msg = (await supabase.from('service_cases').update({ hospital_name: UNKNOWN_HOSPITAL }).in('id', ids)).error?.message
    }
    setBusy(false)
    if (msg) return alert(`${t('저장 실패')}: ${msg}`)
    setTargets(p => { const o = { ...p }; delete o[name]; return o }); refresh()
  }

  const input = 'w-full border border-slate-300 rounded-lg px-3 py-2 text-sm'
  const card = 'bg-white p-6 rounded-2xl shadow-sm border border-slate-200'
  if (loading) return <div className={card}>{t('불러오는 중...')}</div>
  return (
    <div className="space-y-4">
      {isAdmin && loose.length > 0 && (
        <div className={card}>
          <h3 className="text-lg font-black text-slate-800">{t('정리할 병원명')} <span className="text-sm text-amber-700">{loose.length}{t('개')}</span></h3>
          <p className="text-xs text-slate-500 mt-1 mb-3">{t('예전에 직접 입력한 이름입니다. 맞는 병원을 고르면 그 이름의 이력이 한 번에 바뀌고, 예전 이름은 별칭으로 남습니다.')}</p>
          <div className="divide-y divide-slate-100">
            {loose.map(r => {
              const g = targets[r.name] || { v: { id: null, name: '' }, dept: '' }
              const set = (p: Partial<typeof g>) => setTargets(x => ({ ...x, [r.name]: { ...g, ...p } }))
              return (
                <div key={r.name} className="py-2 grid grid-cols-1 md:grid-cols-[1.2fr_1.4fr_0.8fr_auto] gap-2 items-center text-sm">
                  <div><b>{r.name || t('(빈칸)')}</b> <span className="text-xs text-slate-500">{r.n}{t('건')}{r.dealers.size ? ` · ${[...r.dealers].slice(0, 2).join(', ')}` : ''}</span></div>
                  <HospitalPicker value={g.v} dealers={dealers} allowUnknown onChange={v => set({ v })} className={input} />
                  <input value={g.dept} onChange={e => set({ dept: e.target.value })} placeholder={t('부서 (있으면)')} className={input} />
                  <button onClick={() => link(r.name, r.n)} disabled={!g.v.name || busy} className="px-4 py-2 rounded-lg bg-blue-600 text-white font-bold disabled:opacity-30">{t('적용')}</button>
                </div>
              )
            })}
          </div>
        </div>
      )}

      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <h3 className="text-lg font-black text-slate-800">{t('병원 목록')} <span className="text-sm text-blue-700">{rows.length}{t('건')}</span></h3>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder={t('병원명 / 별칭 / 지역 검색')} className="border border-slate-300 rounded-lg px-3 py-2 text-sm w-64" />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-slate-500 border-b"><th className="p-2">{t('병원명')}</th><th className="p-2">{t('지역')}</th><th className="p-2">{t('별칭')}</th><th className="p-2">{t('거래처 코드')}</th><th className="p-2 text-right">{t('서비스')}</th><th /></tr></thead>
            <tbody>
              {list.map(h => (
                <tr key={h.id} className={`border-b border-slate-100 ${h.is_active ? '' : 'opacity-50'}`}>
                  <td className="p-2 font-bold">{h.name}{!h.is_active && <span className="ml-1 text-xs font-normal">({t('사용 안 함')})</span>}</td><td className="p-2">{h.area || '-'}</td>
                  <td className="p-2 text-xs text-slate-500">{(h.aliases || []).join(', ') || '-'}</td><td className="p-2 font-mono text-xs">{h.dealer_code || '-'}</td>
                  <td className="p-2 text-right">{counts[h.id] || 0}{t('건')}</td>
                  <td className="p-2 text-right"><button onClick={() => setEdit({ h, name: h.name, area: h.area || '', aliases: (h.aliases || []).join(', '), active: h.is_active, into: { id: null, name: '' } })} className="px-3 py-1 rounded-lg border border-slate-200 text-xs font-bold hover:bg-slate-50">{t('수정')}</button></td>
                </tr>
              ))}
              {list.length === 0 && <tr><td colSpan={6} className="p-6 text-center text-slate-400">{t('등록된 병원이 없습니다. 서비스 접수에서 병원을 고르면 여기에 쌓입니다.')}</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {edit && (
        <div className="fixed inset-0 bg-slate-900/60 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-3 text-sm max-h-[90vh] overflow-y-auto">
            <h3 className="text-lg font-black">{t('병원 수정')}</h3>
            <label className="block font-bold">{t('병원명')}<input value={edit.name} disabled={!isAdmin} onChange={e => setEdit({ ...edit, name: e.target.value })} className={`${input} mt-1 disabled:bg-slate-50`} /></label>
            <label className="block font-bold">{t('지역')}<input value={edit.area} onChange={e => setEdit({ ...edit, area: e.target.value })} placeholder={t('지역 (예: 서울 송파)')} className={`${input} mt-1`} /></label>
            <label className="block font-bold">{t('별칭')} <span className="text-xs font-normal text-slate-400">{t('쉼표로 구분 (예: 아산병원, 서울아산)')}</span><input value={edit.aliases} onChange={e => setEdit({ ...edit, aliases: e.target.value })} className={`${input} mt-1`} /></label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={edit.active} onChange={e => setEdit({ ...edit, active: e.target.checked })} />{t('사용 (끄면 검색에 나오지 않음)')}</label>
            {isAdmin && (
              <div className="border-t pt-3 space-y-2">
                <div className="font-bold">{t('다른 병원으로 합치기')}</div>
                {rows.filter(h => h.id !== edit.h.id && isSimilar(h.name, edit.h.name)).length > 0 &&
                  <p className="text-xs text-amber-700">{t('이름이 비슷한 병원')}: {rows.filter(h => h.id !== edit.h.id && isSimilar(h.name, edit.h.name)).slice(0, 5).map(h => h.name).join(', ')}</p>}
                <div className="flex gap-2"><div className="flex-1"><HospitalPicker value={edit.into} dealers={dealers} onChange={v => setEdit(p => p && ({ ...p, into: v }))} className={input} /></div>
                  <button onClick={merge} disabled={!edit.into.id || busy} className="px-4 rounded-lg bg-rose-600 text-white font-bold disabled:opacity-30">{t('합치기')}</button></div>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button onClick={() => setEdit(null)} className="px-4 py-2 rounded-lg border border-slate-200 font-bold">{t('취소')}</button>
              <button onClick={save} disabled={busy} className="px-4 py-2 rounded-lg bg-blue-600 text-white font-bold disabled:opacity-50">{t('저장')}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
