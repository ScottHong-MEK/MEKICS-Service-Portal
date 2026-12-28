'use client'

import { useState } from 'react'
import { useLang } from '@/app/lib/i18n'
import { supabase } from '@/app/lib/supabase'
import { MENUS, menuState, type MenuDef } from '@/app/lib/menus'
import { ROLE_LABELS, type ManagedUser } from '@/app/actions'

export type MenuPick = { hidden: string[]; granted: string[] }
const NONE: MenuPick = { hidden: [], granted: [] }
const sameList = (a: string[], b: string[]) => a.length === b.length && a.every(x => b.includes(x))
const same = (a: MenuPick, b: MenuPick) => sameList(a.hidden, b.hidden) && sameList(a.granted, b.granted)
const flip = (l: string[], k: string) => l.includes(k) ? l.filter(x => x !== k) : [...l, k]

// 👁️ 계정별 메뉴 권한표: 누가 어떤 메뉴를 보는지 확인하고 체크로 변경 (관리자 전용)
export function MenuAccess({ users, saved, dealerName, onSaved }: {
  users: ManagedUser[]; saved: Record<string, MenuPick>; dealerName: (code: string | null) => string; onSaved: () => Promise<void> | void
}) {
  const { t } = useLang()
  const [draft, setDraft] = useState<Record<string, MenuPick>>({})
  const [saving, setSaving] = useState(false)

  const pickOf = (id: string) => draft[id] ?? saved[id] ?? NONE
  const changed = users.filter(u => draft[u.id] && !same(draft[u.id], saved[u.id] ?? NONE))

  const toggle = (id: string, m: MenuDef) => {
    const cur = pickOf(id)
    setDraft({ ...draft, [id]: m.optIn ? { ...cur, granted: flip(cur.granted, m.key) } : { ...cur, hidden: flip(cur.hidden, m.key) } })
  }

  const save = async () => {
    const opened = changed.filter(u => draft[u.id].granted.includes('sales') && !(saved[u.id] ?? NONE).granted.includes('sales'))
    if (opened.length && !confirm(`${t('다음 계정에 매출 조회를 엽니다. 금액과 거래처가 모두 보입니다. 계속할까요?')}\n\n${opened.map(u => u.full_name || u.email).join('\n')}`)) return
    setSaving(true)
    const fails: string[] = []
    const left: Record<string, MenuPick> = {}
    for (const u of changed) {
      const { data, error } = await supabase.from('profiles').update({ menu_hidden: draft[u.id].hidden, menu_granted: draft[u.id].granted }).eq('user_id', u.id).select('user_id')
      if (error || !data?.length) { fails.push(`${u.full_name || u.email}: ${error?.message || t('저장 권한이 없습니다.')}`); left[u.id] = draft[u.id] }
    }
    await onSaved()
    setDraft(left)
    setSaving(false)
    alert(fails.length ? `${t('저장 실패')}\n${fails.join('\n')}` : t('메뉴 권한을 저장했습니다. 해당 계정은 새로고침하면 적용됩니다.'))
  }

  const table = (title: string, list: ManagedUser[], menus: MenuDef[]) => list.length > 0 && (
    <div className="space-y-2">
      <h3 className="text-sm font-bold text-slate-200">{title}</h3>
      <div className="overflow-x-auto rounded-xl border border-slate-700">
        <table className="w-full text-sm">
          <thead className="bg-slate-900 text-slate-300 text-xs">
            <tr>
              <th className="p-3 text-left sticky left-0 bg-slate-900 min-w-[150px]">{t('이름')}</th>
              {menus.map(m => (
                <th key={m.key} className="p-2 text-center font-semibold min-w-[84px] align-bottom">{t(m.label)}{m.data && <span className="text-amber-300"> *</span>}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-700">
            {list.map(u => (
              <tr key={u.id} className={changed.includes(u) ? 'bg-blue-950/50' : ''}>
                <td className="p-3 sticky left-0 bg-slate-800 whitespace-nowrap">
                  <div className="font-semibold">{u.full_name || u.email}</div>
                  <div className="text-[11px] text-slate-400">{u.role ? t(ROLE_LABELS[u.role]) : ''}{u.dealer_code ? ` · ${dealerName(u.dealer_code)}` : ''}</div>
                </td>
                {menus.map(m => {
                  const st = menuState(m, u.role, pickOf(u.id).hidden, pickOf(u.id).granted)
                  const label = `${u.full_name || u.email} - ${t(m.label)}`
                  return (
                    <td key={m.key} className="p-2 text-center">
                      {st === 'none' ? <span className="text-slate-500" title={t('권한 없음')} aria-label={`${label}: ${t('권한 없음')}`}>–</span>
                        : st === 'fixed' ? <span className="text-emerald-400" title={t('항상 보임')} aria-label={`${label}: ${t('항상 보임')}`}>✔</span>
                          : <input type="checkbox" checked={st === 'on'} disabled={saving} onChange={() => toggle(u.id, m)} aria-label={label} className="w-4 h-4 accent-blue-500 cursor-pointer" />}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )

  return (
    <section className="bg-slate-800 p-6 rounded-2xl border border-slate-700 space-y-5 shadow-xl">
      <div className="flex justify-between items-start flex-wrap gap-3">
        <div>
          <h2 className="text-lg font-bold text-white">{t('👁️ 계정별 메뉴 권한')}</h2>
          <p className="text-xs text-slate-400 mt-1">{t('체크 = 메뉴 보임, 체크 해제 = 숨김 / ✔ 항상 보임 / – 권한 없음 (변경 불가)')}</p>
          <p className="text-xs text-amber-300 mt-1">{t('* 표시 메뉴는 숨기면 데이터 조회도 막힙니다. 나머지는 메뉴만 숨깁니다.')}</p>
          <p className="text-xs text-amber-300 mt-1">{t('매출 분석은 기본 숨김이며, 체크한 계정은 조회만 됩니다. 업로드·수정은 관리자만 가능합니다.')}</p>
        </div>
        <div className="flex gap-2">
          {changed.length > 0 && <button type="button" onClick={() => setDraft({})} disabled={saving} className="bg-slate-600 hover:bg-slate-500 disabled:opacity-50 px-4 py-2 rounded-lg text-sm font-bold">{t('취소')}</button>}
          <button type="button" onClick={save} disabled={saving || changed.length === 0} className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 px-4 py-2 rounded-lg text-sm font-bold whitespace-nowrap">
            {saving ? t('처리 중...') : `${t('변경 저장')}${changed.length ? ` (${changed.length})` : ''}`}
          </button>
        </div>
      </div>
      {table(t('본사 계정'), users.filter(u => u.role?.startsWith('hq_')), MENUS.filter(m => m.hq))}
      {table(t('대리점 계정'), users.filter(u => u.role?.startsWith('dealer_')), MENUS.filter(m => m.dealer))}
    </section>
  )
}
