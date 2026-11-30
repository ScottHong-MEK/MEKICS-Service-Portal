// 📷 서비스 사진 / 동영상 첨부
//  - 사진: 브라우저에서 긴 변 1920px, JPEG 80% 로 줄여서 올림 (보통 장당 0.3~0.8MB)
//  - 동영상: 압축 없이 올리되 1개당 최대 50MB (Supabase 무료 플랜 파일 1개 한도)
//  - 저장 위치: service-attachments 저장소 / cases 폴더

import { supabase } from './supabase'

export const MEDIA_BUCKET = 'service-attachments'
export const MAX_VIDEO_MB = 50
export const MAX_IMAGE_MB = 30          // 줄이기 전 원본 한도
const MAX_SIDE = 1920
const JPEG_QUALITY = 0.8

const VIDEO_EXT = /\.(mp4|mov|m4v|webm|avi|3gp)(\?|$)/i
const IMAGE_EXT = /\.(jpe?g|png|gif|webp|bmp|heic|heif)(\?|$)/i
export const isVideoUrl = (u: string) => VIDEO_EXT.test(u)
export const isImageUrl = (u: string) => IMAGE_EXT.test(u)

// 🔗 링크 (Google Drive 등) — 큰 동영상은 드라이브에 올리고 링크만 저장
export const isStorageUrl = (u: string) => u.includes(`/object/public/${MEDIA_BUCKET}/`)
export const isDriveUrl = (u: string) => /(^https?:\/\/)?(drive|docs)\.google\.com\//i.test(u)
// 드라이브 파일 링크 → 포털 안에서 재생/미리보기 주소 (/preview)
export const drivePreviewUrl = (u: string) => {
  const m = u.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) || u.match(/[?&]id=([a-zA-Z0-9_-]+)/)
  return m ? `https://drive.google.com/file/d/${m[1]}/preview` : null
}
export const isValidLink = (u: string) => /^https?:\/\/[^\s]+\.[^\s]+/i.test(u.trim())

// 공개 URL → 저장소 경로
export const storagePathFromUrl = (u: string) => {
  const m = u.split(`/object/public/${MEDIA_BUCKET}/`)[1]
  return m ? decodeURIComponent(m.split('?')[0]) : null
}

// 사진 줄이기 (실패하면 원본 그대로)
async function compressImage(file: File): Promise<Blob> {
  if (file.type === 'image/gif') return file
  try {
    const bmp = await createImageBitmap(file)
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height))
    const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale)
    const c = document.createElement('canvas')
    c.width = w; c.height = h
    c.getContext('2d')!.drawImage(bmp, 0, 0, w, h)
    const blob: Blob | null = await new Promise(r => c.toBlob(r, 'image/jpeg', JPEG_QUALITY))
    return blob && blob.size < file.size ? blob : file
  } catch {
    return file   // 예: 일부 브라우저의 HEIC(아이폰 사진)
  }
}

export type UploadResult = { urls: string[]; skipped: string[]; tooBig: string[]; savedMB: number }

export async function uploadCaseMedia(files: File[]): Promise<UploadResult> {
  const urls: string[] = [], skipped: string[] = [], tooBig: string[] = []
  let before = 0, after = 0
  for (const f of files) {
    const isVideo = f.type.startsWith('video/') || VIDEO_EXT.test(f.name)
    const isImage = f.type.startsWith('image/') || IMAGE_EXT.test(f.name)
    const mb = f.size / 1048576
    if (isVideo && mb > MAX_VIDEO_MB) { tooBig.push(`${f.name} (${mb.toFixed(0)}MB)`); continue }
    if (isImage && mb > MAX_IMAGE_MB) { tooBig.push(`${f.name} (${mb.toFixed(0)}MB)`); continue }
    if (!isVideo && !isImage) { skipped.push(`${f.name}`); continue }

    let body: Blob = f
    let ext = (f.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '')
    if (isImage) {
      body = await compressImage(f)
      if (body !== f) ext = 'jpg'
    }
    before += f.size; after += body.size
    const path = `cases/${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`
    const { error } = await supabase.storage.from(MEDIA_BUCKET).upload(path, body, { contentType: body.type || f.type || undefined })
    if (error) { skipped.push(`${f.name}: ${error.message}`); continue }
    const { data } = supabase.storage.from(MEDIA_BUCKET).getPublicUrl(path)
    if (data.publicUrl) urls.push(data.publicUrl)
  }
  return { urls, skipped, tooBig, savedMB: Math.max(0, (before - after) / 1048576) }
}
