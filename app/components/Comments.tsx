'use client'

// 💬 건별 댓글 — 서비스 이력(case) / 고객불만·MR(doc)
//  - 그때그때 주고받은 내용(메일·전화·회의 내용 등)을 시간순으로 기록
//  - 본인 댓글만 수정 / 삭제 (삭제는 '삭제된 댓글'로 남음)
//  - Ctrl + Enter 로 등록

import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useLang } from '../lib/i18n'
import { pickName, pickPosition } from '../lib/names'

type Comment = { id: number; body: string; author: string; created_at: string; updated_at: string | null; deleted: boolean }

export function CommentThread({ targetType, targetId, myUserId, isAdmin, className = '', onChanged }: {
  targetType: 'case' | 'doc'; targetId: string; myUserId?: string | null; isAdmin?: boolean; className?: string
  onChanged?: () => void        // 댓글 수 갱신용
}) {
  const { t, lang } = useLang()
  const [items, setItems] = useState<Comment[]>([])
  const [names, setNames] = useState<Record<string, { full_name: string; name_en?: string | null; position: string | null }>>({})
  const [text, setText] = useState('')
  const [editing, setEditing] = useState<{ id: number; body: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(false)

  const load = async () => {
    const { data, error } = await supabase.from('comments').select('*')
      .eq('target_type', targetType).eq('target_id', targetId).order('created_at', { ascending: true })
    setLoaded(true)
    if (error || !data) return
    setItems(data as Comment[])
    const ids = Array.from(new Set((data as Comment[]).map(c => c.author)))
    if (ids.length) {
      const { data: cards } = await supabase.rpc('signature_cards', { ids })
      if (cards) setNames(Object.fromEntries((cards as any[]).map(c => [c.user_id, c])))
    }
  }
  useEffect(() => { setItems([]); setLoaded(false); load() }, [targetType, targetId])

  const add = async () => {
    const body = text.trim()
    if (!body) return
    setBusy(true)
    const { error } = await supabase.from('comments').insert([{ target_type: targetType, target_id: targetId, body }])
    setBusy(false)
    if (error) return alert(`${t('댓글 등록 실패')}: ${error.message}`)
    setText('')
    load(); onChanged?.()
  }
  const saveEdit = async () => {
    if (!editing || !editing.body.trim()) return
    const { error } = await supabase.from('comments').update({ body: editing.body.trim() }).eq('id', editing.id)
    if (error) return alert(`${t('저장 실패')}: ${error.message}`)
    setEditing(null); load(); onChanged?.()
  }
  const remove = async (c: Comment) => {
    if (!confirm(t('이 댓글을 삭제하시겠습니까?'))) return
    const { error } = await supabase.from('comments').update({ deleted: true }).eq('id', c.id)
    if (error) return alert(`${t('삭제 실패')}: ${error.message}`)
    load(); onChanged?.()
  }
  const fmt = (v: string) => new Date(v).toLocaleString('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
  const live = items.filter(c => !c.deleted).length

  return (
    <div className={`bg-white border border-slate-200 rounded-2xl p-4 text-sm print:hidden ${className}`}>
      <p className="font-black text-slate-800 mb-3">💬 {t('댓글')} <span className="text-slate-400 font-bold">({live})</span></p>

      {loaded && items.length === 0 && <p className="text-xs text-slate-400 mb-3">{t('아직 댓글이 없습니다. 주고받은 내용(메일, 통화, 회의 결과 등)을 남겨 두세요.')}</p>}
      <ul className="space-y-2 mb-3 max-h-[420px] overflow-y-auto">
        {items.map(c => {
          const who = names[c.author]
          const mine = c.author === myUserId
          return (
            <li key={c.id} className={`rounded-xl px-3 py-2 border ${mine ? 'bg-blue-50/60 border-blue-100' : 'bg-slate-50 border-slate-100'}`}>
              <div className="flex items-center gap-2 text-xs">
                <b className="text-slate-800">{who ? pickName(who, lang) : t('알 수 없음')}{who?.position ? ` ${pickPosition(who.position, lang)}` : ''}</b>
                <span className="text-slate-400 font-mono">{fmt(c.created_at)}</span>
                {c.updated_at && !c.deleted && <span className="text-slate-400">({t('수정됨')})</span>}
                {!c.deleted && (mine || isAdmin) && editing?.id !== c.id && (
                  <span className="ml-auto flex gap-2">
                    {mine && <button onClick={() => setEditing({ id: c.id, body: c.body })} className="text-slate-500 hover:text-blue-700">{t('수정')}</button>}
                    <button onClick={() => remove(c)} className="text-slate-500 hover:text-rose-600">{t('삭제')}</button>
                  </span>
                )}
              </div>
              {c.deleted ? (
                <p className="text-xs text-slate-400 italic mt-1">{t('삭제된 댓글입니다.')}</p>
              ) : editing?.id === c.id ? (
                <div className="mt-1 space-y-1">
                  <textarea rows={3} value={editing.body} onChange={e => setEditing({ ...editing, body: e.target.value })}
                    onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) saveEdit() }}
                    className="w-full border border-blue-300 rounded-lg p-2 text-sm resize-y" />
                  <div className="flex justify-end gap-2">
                    <button onClick={() => setEditing(null)} className="text-xs px-3 py-1 rounded-lg bg-slate-100 font-bold">{t('취소')}</button>
                    <button onClick={saveEdit} className="text-xs px-3 py-1 rounded-lg bg-blue-600 text-white font-bold">{t('저장')}</button>
                  </div>
                </div>
              ) : (
                <p className="mt-1 whitespace-pre-line text-slate-800 break-words">{c.body}</p>
              )}
            </li>
          )
        })}
      </ul>

      <div className="flex gap-2 items-end">
        <textarea rows={2} value={text} onChange={e => setText(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) add() }}
          placeholder={t('댓글 입력 (Ctrl + Enter 로 등록)')} className="flex-1 border border-slate-300 rounded-xl px-3 py-2 text-sm resize-y focus:border-blue-500 outline-none" />
        <button onClick={add} disabled={busy || !text.trim()} className="bg-slate-800 hover:bg-slate-900 disabled:opacity-40 text-white font-bold px-4 py-2 rounded-xl text-sm">{t('등록')}</button>
      </div>
    </div>
  )
}
