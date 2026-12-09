'use client'
// 🔒 서비스 첨부 사진/동영상 표시
//  - 저장소(service-attachments)는 비공개. DB 에는 파일 주소를 그대로 보관하고,
//    화면에 보여줄 때만 로그인한 사용자에게 1시간짜리 임시 주소(서명 URL)를 받아서 씀.
//  - 권한(본사 전체 / 대리점은 자기 건)은 Supabase 저장소 규칙이 판단함.

import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { MEDIA_BUCKET, isVideoUrl, storagePathFromUrl } from '../lib/media'

export default function CaseMedia({ url, index }: { url: string; index: number }) {
  const [src, setSrc] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let alive = true
    const path = storagePathFromUrl(url)
    if (!path) { setFailed(true); return }
    supabase.storage.from(MEDIA_BUCKET).createSignedUrl(path, 3600).then(({ data, error }) => {
      if (!alive) return
      if (error || !data?.signedUrl) setFailed(true)
      else setSrc(data.signedUrl)
    })
    return () => { alive = false }
  }, [url])

  if (failed) return <div className="w-full h-36 flex items-center justify-center text-[11px] text-slate-400">🔒 열 수 없음 / No access</div>
  if (!src) return <div className="w-full h-36 animate-pulse bg-slate-100" />
  return isVideoUrl(url)
    ? <video src={src} controls preload="metadata" className="w-full h-36 object-contain bg-black" />
    : <a href={src} target="_blank" rel="noreferrer"><img src={src} alt={`photo ${index + 1}`} loading="lazy" className="w-full h-36 object-cover" /></a>
}
