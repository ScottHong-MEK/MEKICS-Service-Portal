// 🏥 병원 이름 비교·검색 규칙 (병원명 통일용)
export type Hospital = {
  id: string; name: string; area: string | null; country_code: string
  dealer_code: string | null; aliases: string[]; is_active: boolean
}
export const UNKNOWN_HOSPITAL = '병원 미확인'

// 비교용 이름: 띄어쓰기·괄호·법인 표기·'대학교/대' 차이를 없앰
//  예) '(학)가톨릭대학교서울성모병원' → '가톨릭대서울성모병원', '경주동국대학교병원' = '경주동국대병원'
export const hospKey = (v?: string | null) => String(v || '').normalize('NFC').toLowerCase()
  .replace(/\((의|재|학|사|주|유|복)\)/g, '').replace(/의료법인|학교법인|재단법인|사회복지법인|주식회사/g, '')
  .replace(/대학교/g, '대').replace(/[\s()\-_.,·/&'"]/g, '')

// 병원 종류를 뺀 핵심 이름 ('서울아산병원' → '서울아산')
const core = (k: string) => k.replace(/(요양병원|한방병원|동물병원|병원|의료원|의원|hospital|medicalcenter)$/, '')

// 거래처 중 병원으로 볼 곳 (대리점·구급업체 제외)
export const isHospitalDealer = (code: string, name: string) =>
  /^[AB]/.test(code) && !/구급|이송|협동조합/.test(name) && /병원|의료원|의원|의료센터|메디컬센터|메디컬 센터|클리닉|hospital|clinic|medical cent(er|re)/i.test(name)

const bigrams = (s: string) => { const o = new Set<string>(); for (let i = 0; i < s.length - 1; i++) o.add(s.slice(i, i + 2)); return o }
function dice(a: string, b: string) {
  const [x, y] = [bigrams(a), bigrams(b)]
  if (!x.size || !y.size) return 0
  let n = 0; x.forEach(g => { if (y.has(g)) n++ })
  return (2 * n) / (x.size + y.size)
}
// 새 병원 등록 전 "혹시 이 병원인가요?" 판단 (자동으로 합치지는 않음)
export function isSimilar(a: string, b: string) {
  const [x, y] = [hospKey(a), hospKey(b)]
  if (!x || !y) return false
  if (x === y) return true
  const [p, q] = [core(x), core(y)]
  if (Math.min(p.length, q.length) >= 2 && (p.includes(q) || q.includes(p))) return true
  return dice(x, y) >= 0.75
}
// 검색 순위: 0 정확 → 1 앞부분 → 2 포함, 없으면 -1
export function matchRank(q: string, names: string[]) {
  const k = hospKey(q); if (!k) return 2
  let best = -1
  for (const n of names) {
    const h = hospKey(n)
    const r = h === k ? 0 : h.startsWith(k) ? 1 : h.includes(k) ? 2 : -1
    if (r >= 0 && (best < 0 || r < best)) best = r
  }
  return best
}
