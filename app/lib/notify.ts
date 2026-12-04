import { supabase } from './supabase'

// 📧 고객불만 / MR 문서 접수 알림 (서버 함수가 문서당 1회만 발송, 작성 중인 MR 제외)
export const notifyDoc = (docId?: string | null) => {
  if (!docId) return
  supabase.functions.invoke('notify-case', { body: { doc_id: docId } }).catch(() => { /* 알림 실패는 저장에 영향 없음 */ })
}
