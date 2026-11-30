'use client'

// 👤 마이페이지: 본인 정보 / 결재 서명 / 비밀번호 변경
//  - 이름 · 부서 · 연락처 · 서명은 본인이 수정 (DB 함수 update_my_profile)
//  - 역할 · 직책 · 결재 권한은 관리자 설정에서만 변경

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { supabase } from '../lib/supabase'
import { useLang } from '../lib/i18n'
import { pickPosition } from '../lib/names'
import { ROLE_LABELS, type Role } from '../actions'

const LEVEL_LABELS: Record<string, string> = { none: '결재 권한 없음', review: '검토 (팀원)', final: '최종 승인 (그룹장/팀장)' }
const SIG_W = 400
const SIG_H = 160

export default function MyPage() {
  const { t, lang } = useLang()
  const [loading, setLoading] = useState(true)
  const [email, setEmail] = useState('')
  const [profile, setProfile] = useState<any>(null)
  const [form, setForm] = useState({ full_name: '', name_en: '', department: '', phone: '' })
  const [signature, setSignature] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [pw, setPw] = useState({ next: '', confirm: '' })

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const drawing = useRef(false)
  const [drawn, setDrawn] = useState(false)

  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { setLoading(false); return }
      setEmail(user.email || '')
      const { data } = await supabase.from('profiles').select('*').eq('user_id', user.id).maybeSingle()
      setProfile(data)
      setForm({ full_name: data?.full_name || '', name_en: data?.name_en || '', department: data?.department || '', phone: data?.phone || '' })
      setSignature(data?.signature || null)
      setLoading(false)
    })()
  }, [])

  // ✍️ 서명 패드
  const ctx = () => {
    const c = canvasRef.current?.getContext('2d')
    if (c) { c.lineWidth = 2.6; c.lineCap = 'round'; c.lineJoin = 'round'; c.strokeStyle = '#0f172a' }
    return c
  }
  const pos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    return { x: (e.clientX - r.left) * (SIG_W / r.width), y: (e.clientY - r.top) * (SIG_H / r.height) }
  }
  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    drawing.current = true
    const c = ctx(); const p = pos(e)
    c?.beginPath(); c?.moveTo(p.x, p.y)
  }
  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return
    const c = ctx(); const p = pos(e)
    c?.lineTo(p.x, p.y); c?.stroke()
    setDrawn(true)
  }
  const onUp = () => { drawing.current = false }
  const clearPad = () => {
    canvasRef.current?.getContext('2d')?.clearRect(0, 0, SIG_W, SIG_H)
    setDrawn(false)
  }
  const usePad = () => {
    if (!drawn || !canvasRef.current) return alert(t('서명 칸에 먼저 서명해 주세요.'))
    setSignature(canvasRef.current.toDataURL('image/png'))
    clearPad()
  }

  // 서명 이미지 파일 올리기 → 400x160 안에 맞춰 줄임
  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    if (!f.type.startsWith('image/')) return alert(t('이미지 파일만 올릴 수 있습니다.'))
    const img = new Image()
    img.onload = () => {
      const c = document.createElement('canvas')
      c.width = SIG_W; c.height = SIG_H
      const scale = Math.min(SIG_W / img.width, SIG_H / img.height, 1)
      const w = img.width * scale, h = img.height * scale
      c.getContext('2d')?.drawImage(img, (SIG_W - w) / 2, (SIG_H - h) / 2, w, h)
      setSignature(c.toDataURL('image/png'))
      URL.revokeObjectURL(img.src)
    }
    img.src = URL.createObjectURL(f)
  }

  const saveProfile = async () => {
    if (!form.full_name.trim() && !form.name_en.trim()) return alert(t('이름을 입력해 주세요.'))
    setSaving(true)
    const { error } = await supabase.rpc('update_my_profile', {
      p_full_name: form.full_name, p_phone: form.phone, p_department: form.department, p_signature: signature, p_name_en: form.name_en,
    })
    setSaving(false)
    if (error) return alert(`${t('저장 실패')}: ${error.message}`)
    alert(t('저장되었습니다.'))
  }

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (pw.next.length < 8) return alert(t('비밀번호는 8자 이상이어야 합니다.'))
    if (pw.next !== pw.confirm) return alert(t('새 비밀번호가 서로 다릅니다.'))
    const { error } = await supabase.auth.updateUser({ password: pw.next })
    if (error) return alert(`${t('비밀번호 변경 실패')}: ${error.message}`)
    setPw({ next: '', confirm: '' })
    alert(t('비밀번호가 변경되었습니다.'))
  }

  const input = 'w-full border border-slate-300 rounded-xl px-4 py-2.5 outline-none focus:border-blue-500'

  if (loading) return <div className="p-10 text-center text-slate-500">{t('불러오는 중...')}</div>
  if (!email) return (
    <div className="p-10 text-center space-y-4">
      <p className="text-slate-600">{t('로그인이 필요합니다.')}</p>
      <Link href="/" className="text-blue-600 underline font-bold">{t('← 메인 포털로')}</Link>
    </div>
  )

  return (
    <div className="min-h-screen bg-slate-50 p-4 md:p-8">
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="flex justify-between items-center">
          <h1 className="text-2xl font-black text-slate-800">{t('👤 마이페이지')}</h1>
          <Link href="/" className="bg-white border border-slate-200 hover:bg-slate-100 px-4 py-2 rounded-lg text-blue-600 text-sm font-bold">{t('← 메인 포털로')}</Link>
        </div>

        {/* 계정 정보 (관리자가 지정) */}
        <section className="bg-white rounded-2xl border border-slate-200 p-6 grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
          <div><p className="text-xs text-slate-500">{t('이메일 (ID)')}</p><p className="font-mono font-bold">{email}</p></div>
          <div><p className="text-xs text-slate-500">{t('역할')}</p><p className="font-bold">{profile?.role ? t(ROLE_LABELS[profile.role as Role] || profile.role) : '-'}</p></div>
          <div><p className="text-xs text-slate-500">{t('직책')}</p><p className="font-bold">{pickPosition(profile?.position, lang) || '-'}</p></div>
          <div><p className="text-xs text-slate-500">{t('결재 권한')}</p><p className="font-bold">{t(LEVEL_LABELS[profile?.approval_level || 'none'])}</p></div>
          <p className="col-span-2 md:col-span-4 text-[11px] text-slate-400">{t('역할 · 직책 · 결재 권한은 관리자 설정에서 변경합니다.')}</p>
        </section>

        {/* 내 정보 */}
        <section className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4 text-sm">
          <h2 className="font-black text-slate-800">{t('내 정보')}</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div><label className="block font-bold text-slate-700 mb-1">{t('한글 이름')}</label><input className={input} value={form.full_name} onChange={e => setForm({ ...form, full_name: e.target.value })} placeholder={t('예: 홍길동')} /></div>
            <div><label className="block font-bold text-slate-700 mb-1">{t('영문 이름')}</label><input className={input} value={form.name_en} onChange={e => setForm({ ...form, name_en: e.target.value })} placeholder="Gildong Hong" /></div>
            <p className="md:col-span-2 text-[11px] text-slate-400 -mt-2">{t('한국어 화면에는 한글 이름, EN 화면에는 영문 이름이 표시됩니다. 한쪽만 입력하면 그 이름으로 표시됩니다.')}</p>
            <div><label className="block font-bold text-slate-700 mb-1">{t('부서')}</label><input className={input} value={form.department} onChange={e => setForm({ ...form, department: e.target.value })} placeholder={t('예: 고객서비스팀')} /></div>
            <div><label className="block font-bold text-slate-700 mb-1">{t('연락처')}</label><input className={input} value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} /></div>
          </div>

          {/* 결재 서명 */}
          <div className="border-t border-slate-100 pt-4 space-y-3">
            <h3 className="font-bold text-slate-800">{t('✍️ 결재 서명')}</h3>
            <p className="text-xs text-slate-500">{t('결재(작성/검토/승인) 시 서비스 레포트 결재란에 자동으로 들어갑니다. 서명이 없으면 이름이 들어갑니다.')}</p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <p className="text-xs font-bold text-slate-600 mb-1">{t('현재 서명')}</p>
                <div className="h-[100px] border border-slate-200 rounded-xl flex items-center justify-center bg-slate-50">
                  {signature ? <img src={signature} alt="signature" className="max-h-[90px] object-contain" /> : <span className="text-xs text-slate-400">{t('등록된 서명 없음')}</span>}
                </div>
                <div className="flex gap-2 mt-2">
                  <label className="cursor-pointer bg-slate-100 hover:bg-slate-200 px-3 py-1.5 rounded-lg text-xs font-bold">
                    {t('🖼️ 서명 이미지 올리기')}
                    <input type="file" accept="image/*" className="hidden" onChange={onFile} />
                  </label>
                  {signature && <button onClick={() => setSignature(null)} className="bg-white border border-slate-200 hover:bg-rose-50 text-rose-600 px-3 py-1.5 rounded-lg text-xs font-bold">{t('서명 삭제')}</button>}
                </div>
              </div>
              <div>
                <p className="text-xs font-bold text-slate-600 mb-1">{t('직접 서명하기 (마우스 / 터치)')}</p>
                <canvas ref={canvasRef} width={SIG_W} height={SIG_H}
                  onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={onUp}
                  className="w-full h-[100px] border-2 border-dashed border-slate-300 rounded-xl bg-white touch-none cursor-crosshair" />
                <div className="flex gap-2 mt-2">
                  <button onClick={clearPad} className="bg-white border border-slate-200 hover:bg-slate-100 px-3 py-1.5 rounded-lg text-xs font-bold">{t('지우기')}</button>
                  <button onClick={usePad} className="bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 rounded-lg text-xs font-bold">{t('이 서명 사용')}</button>
                </div>
              </div>
            </div>
          </div>

          <div className="flex justify-end">
            <button disabled={saving} onClick={saveProfile} className="bg-blue-600 hover:bg-blue-700 text-white font-bold px-6 py-2.5 rounded-xl shadow disabled:opacity-50">{saving ? t('저장 중...') : t('내 정보 저장')}</button>
          </div>
        </section>

        {/* 비밀번호 변경 */}
        <section className="bg-white rounded-2xl border border-slate-200 p-6 text-sm">
          <h2 className="font-black text-slate-800 mb-4">{t('🔑 비밀번호 변경')}</h2>
          <form onSubmit={changePassword} autoComplete="off" className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
            <div><label className="block font-bold text-slate-700 mb-1">{t('새 비밀번호')}</label><input type="password" autoComplete="new-password" className={input} value={pw.next} onChange={e => setPw({ ...pw, next: e.target.value })} placeholder={t('8자 이상')} /></div>
            <div><label className="block font-bold text-slate-700 mb-1">{t('새 비밀번호 확인')}</label><input type="password" autoComplete="new-password" className={input} value={pw.confirm} onChange={e => setPw({ ...pw, confirm: e.target.value })} /></div>
            <button type="submit" className="bg-slate-800 hover:bg-slate-900 text-white font-bold px-6 py-2.5 rounded-xl">{t('비밀번호 변경')}</button>
          </form>
        </section>
      </div>
    </div>
  )
}
