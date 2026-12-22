'use client'

import { useEffect, useState } from 'react'
import { supabase } from './supabase'

// 관리자(hq_admin) 여부. null = 확인 중. 화면 표시용이며, 실제 권한은 서버(admin-users 함수, DB 규칙)가 따로 확인함
export function useIsAdmin(): boolean | null {
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null)
  useEffect(() => {
    let alive = true
    let last: string | null | undefined
    const check = async (uid: string | null) => {
      if (uid === last) return
      last = uid
      if (!uid) { if (alive) setIsAdmin(false); return }
      if (alive) setIsAdmin(null)
      const { data } = await supabase.from('profiles').select('role').eq('user_id', uid).maybeSingle()
      if (alive && last === uid) setIsAdmin(data?.role === 'hq_admin')
    }
    supabase.auth.getSession().then(({ data }) => check(data.session?.user?.id ?? null))
    // 콜백 안에서 바로 조회하면 로그인 처리와 엉킬 수 있어 다음 순서로 미룸
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_e, s) => { setTimeout(() => check(s?.user?.id ?? null), 0) })
    return () => { alive = false; subscription.unsubscribe() }
  }, [])
  return isAdmin
}
