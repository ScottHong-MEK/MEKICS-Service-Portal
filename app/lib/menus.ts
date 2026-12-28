// 왼쪽 메뉴 목록 + 계정별 숨김 규칙 (포털 메뉴 / 관리자 설정의 메뉴 권한표가 같이 사용)
//  · 숨긴 메뉴는 profiles.menu_hidden 에 저장, 관리자(hq_admin)는 항상 전체 표시
//  · optIn: 기본은 숨김, 관리자가 체크한 본사 계정만 조회 (profiles.menu_granted 에 저장)
//  · locked: 첫 화면이라 숨길 수 없음 / data: 숨기면 DB에서도 조회가 막힘 (can_menu 함수)
export type MenuKey = 'home' | 'production' | 'sales' | 'dealerhome' | 'myequip' | 'service' | 'complaints' | 'mr'
  | 'install' | 'tradein' | 'dealers' | 'warranty' | 'pricelist' | 'exploded' | 'downloads'

export type MenuDef = { key: MenuKey; label: string; hq: boolean; dealer: boolean; optIn?: boolean; locked?: boolean; data?: boolean }

export const MENUS: MenuDef[] = [
  { key: 'home', label: '📊 종합 대시보드', hq: true, dealer: false, locked: true },
  { key: 'production', label: '🏭 생산이력조회', hq: true, dealer: false },
  { key: 'sales', label: '💰 매출 분석', hq: true, dealer: false, optIn: true, data: true },
  { key: 'dealerhome', label: '🏠 대시보드', hq: false, dealer: true, locked: true },
  { key: 'myequip', label: '📦 내 장비', hq: false, dealer: true },
  { key: 'service', label: '🛠️ 서비스 현황', hq: true, dealer: true },
  { key: 'complaints', label: '📣 고객불만', hq: true, dealer: true },
  { key: 'mr', label: '📝 MR', hq: true, dealer: false },
  { key: 'install', label: '🧾 설치확인서', hq: true, dealer: false },
  { key: 'tradein', label: '🔁 보상판매', hq: true, dealer: false, data: true },
  { key: 'dealers', label: '🏢 거래처 관리', hq: true, dealer: false },
  { key: 'warranty', label: '🔍 워런티 조회', hq: true, dealer: true },
  { key: 'pricelist', label: '💲 부품 가격표', hq: true, dealer: true, data: true },
  { key: 'exploded', label: '🧩 3D Exploded View', hq: true, dealer: false, data: true },
  { key: 'downloads', label: '📥 다운로드 센터', hq: true, dealer: true },
]

export type MenuState = 'none' | 'fixed' | 'on' | 'off'   // 권한 없음 / 항상 보임 / 보임 / 숨김

export function menuState(m: MenuDef, role: string | null, hidden: string[] | null | undefined, granted: string[] | null | undefined): MenuState {
  if (!role) return 'none'
  if (!(role.startsWith('dealer_') ? m.dealer : m.hq)) return 'none'
  if (role === 'hq_admin') return 'fixed'
  if (m.optIn) return (granted || []).includes(m.key) ? 'on' : 'off'
  if (m.locked) return 'fixed'
  return (hidden || []).includes(m.key) ? 'off' : 'on'
}
