// 이름 표시: 한국어 화면 → 한글 이름(full_name), EN 화면 → 영문 이름(name_en)
// 한쪽만 있으면 있는 쪽을 보여줌
export type NameLike = { full_name?: string | null; name_en?: string | null; email?: string | null } | null | undefined

export const pickName = (p: NameLike, lang: string) =>
  (lang === 'en' ? (p?.name_en || p?.full_name) : (p?.full_name || p?.name_en)) || p?.email || ''

// 직책 영문 표기 (없는 직책은 그대로)
const POSITION_EN: Record<string, string> = {
  '대표이사': 'CEO', '이사': 'Director', '상무': 'Managing Director', '전무': 'Executive Director',
  '실장': 'General Manager', '그룹장': 'Group Leader', '팀장': 'Team Leader', '파트장': 'Part Leader',
  '부장': 'General Manager', '차장': 'Deputy Manager', '과장': 'Manager', '대리': 'Assistant Manager',
  '주임': 'Senior Staff', '사원': 'Staff', '프로': 'Pro',
}
export const pickPosition = (pos: string | null | undefined, lang: string) =>
  !pos ? '' : lang === 'en' ? (POSITION_EN[pos.trim()] || pos) : pos

export const nameWithPos = (p: (NameLike & { position?: string | null }) | null | undefined, lang: string) => {
  const n = pickName(p, lang); const pos = pickPosition(p?.position, lang)
  return pos ? `${n} ${pos}` : n
}
