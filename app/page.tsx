'use client'

import { useState, useEffect, useRef, useMemo } from 'react'
import Link from 'next/link'
import { supabase } from './lib/supabase'
import * as XLSX from 'xlsx'
import { fetchAll, chunk } from './lib/fetchAll'
import { uploadCaseMedia, isVideoUrl, storagePathFromUrl, MEDIA_BUCKET, MAX_VIDEO_MB, MAX_IMAGE_MB, isStorageUrl, isDriveUrl, drivePreviewUrl, isValidLink } from './lib/media'
import { useLang } from './lib/i18n'
import { LinkPicker, DocEditorModal, DocViewerModal, DocsTab, DocTypeBadge, type LinkedDoc } from './components/LinkedDocs'
import { MrFormModal, isTempMrNo } from './components/MrForm'
import { ComplaintsTab, ComplaintEditorModal, ComplaintViewerModal, RelatedComplaints } from './components/Complaints'
import { DealerHome } from './components/DealerHome'
import { CommentThread } from './components/Comments'
import CaseMedia from './components/CaseMedia'
import { pickName, pickPosition } from './lib/names'
import { APP_VERSION } from './lib/version'
import { MENUS, menuState } from './lib/menus'
import { ExplodedView } from './components/ExplodedView'
import { InstallationsTab, InstallEditorModal, WarrantyBadge, warrantyOf, BASIS_LABEL, type Installation } from './components/Installations'
import { DealersTab, DealerPicker } from './components/Dealers'
import { HospitalPicker, HospitalEquipments, loadHospitals, ensureDealerHospital } from './components/HospitalPicker'
import { HospitalsPanel } from './components/Hospitals'
import { isHospitalDealer, UNKNOWN_HOSPITAL } from './lib/hospitals'
import { TradeInsTab } from './components/TradeIns'
import { SalesAnalysisTab, inSeg, isChinaExit } from './components/SalesAnalysis'
import { PriceListTab } from './components/PriceList'
import { ALPHA3_OPTIONS, toAlpha3 } from './lib/countries'
import { parseProductionHistory, toIsoDate, type ProductionParseResult } from './lib/parsers/productionHistory'

// 🔗 서비스 이력 ↔ 고객불만 / MR 연계 (둘 다 체크 안 하면 '단순건')
type LinkFields = {
  link_complaint: boolean; complaint_ref: string; complaint_summary: string
  link_mr: boolean; mr_ref: string; mr_summary: string
}
const EMPTY_LINK: LinkFields = { link_complaint: false, complaint_ref: '', complaint_summary: '', link_mr: false, mr_ref: '', mr_summary: '' }
const linkFromCase = (c: any): LinkFields => ({
  link_complaint: !!c?.link_complaint, complaint_ref: c?.complaint_ref || '', complaint_summary: c?.complaint_summary || '',
  link_mr: !!c?.link_mr, mr_ref: c?.mr_ref || '', mr_summary: c?.mr_summary || ''
})
const linkPayload = (l: LinkFields) => ({
  link_complaint: l.link_complaint,
  complaint_ref: l.link_complaint ? l.complaint_ref.trim() || null : null,
  complaint_summary: l.link_complaint ? l.complaint_summary.trim() || null : null,
  link_mr: l.link_mr,
  mr_ref: l.link_mr ? l.mr_ref.trim() || null : null,
  mr_summary: l.link_mr ? l.mr_summary.trim() || null : null,
})
// 연계 구분 표시용 라벨 (한국어 키 → t() 로 번역)
const linkLabel = (c: any) => c?.link_complaint && c?.link_mr ? '고객불만+MR 연계' : c?.link_complaint ? '고객불만 연계' : c?.link_mr ? 'MR 연계' : '단순건'
// 📋 MEK 검토 구분 (MSF-820-001 고객서비스요청서 기준 4분류)
const MEK_CATEGORIES = [
  { k: 'vigilance', ko: '의료사고 (Vigilance/부작용 보고)', en: 'Medical accident (Vigilance / side effect report)', desc: '부작용 보고 등 안정성 정보 관리 절차(MQP-822)에 해당', descEn: 'Follow the safety information procedure (MQP-822), e.g. side effect reporting' },
  { k: 'complaint', ko: '고객불만 (시정 및 예방조치)', en: 'Customer complaint (Corrective & preventive action)', desc: '의료기기의 동일성·품질·내구성·신뢰성·안전 또는 성능에 관련된 결함', descEn: 'Defect related to identity, quality, durability, reliability, safety or performance' },
  { k: 'feedback', ko: 'Feedback (고객 요구사항)', en: 'Feedback (Customer requirements)', desc: '의료사고·고객불만·서비스에 해당하지 않는 고객 요구사항', descEn: 'Customer requirements not covered by the other categories' },
  { k: 'service', ko: '서비스 (단순 서비스)', en: 'Service (Simple service)', desc: '', descEn: '' },
] as const
// 값이 비어 있는 기존 건: 고객불만 연계 → 고객불만, 그 외 → 단순 서비스
const catOf = (c: any): string => c?.mek_category || (c?.link_complaint ? 'complaint' : 'service')
const catShort = (k: string, lang: string) => ({ vigilance: lang === 'ko' ? '의료사고' : 'Vigilance', complaint: lang === 'ko' ? '고객불만' : 'Complaint', feedback: 'Feedback', service: lang === 'ko' ? '단순 서비스' : 'Service' } as Record<string, string>)[k] || k
// 🩺 품질보증 판단 (환자 위해 / 부작용 보고 대상)
const HARM_OPTS = [
  { k: 'none', ko: '없음', en: 'None' },
  { k: 'possible', ko: '가능성 있음', en: 'Possible' },
  { k: 'occurred', ko: '발생', en: 'Occurred' },
] as const
const REPORT_OPTS = [
  { k: 'no', ko: '비대상', en: 'Not reportable' },
  { k: 'yes', ko: '보고 대상', en: 'Reportable' },
] as const
const harmLabel = (k: string | null | undefined, lang: string) => { const o = HARM_OPTS.find(x => x.k === k); return o ? (lang === 'ko' ? o.ko : o.en) : '' }
const reportLabel = (k: string | null | undefined, lang: string) => { const o = REPORT_OPTS.find(x => x.k === k); return o ? (lang === 'ko' ? o.ko : o.en) : '' }
const QM_NOTICE_KO = '의료사고 보고 / 고객불만에 해당하는 경우 경영대리인(품질책임자)에게 보고한다.'
const QM_NOTICE_EN = 'In case of a medical accident report / customer complaint, report it to the management representative (quality manager).'

// 📧 의료사고·고객불만 알림 메일 (서버 함수가 필요한 경우에만 1회 발송)
const notifyCase = (caseId?: string | null) => {
  if (!caseId) return
  supabase.functions.invoke('notify-case', { body: { case_id: caseId } }).catch(() => { /* 알림 실패는 저장에 영향 없음 */ })
}
const linkMissingRef = (l: LinkFields) => (l.link_complaint && !l.complaint_ref.trim()) || (l.link_mr && !l.mr_ref.trim())

// 📝 수정 이력에 보여줄 항목 이름
const FIELD_LABELS: Record<string, string> = {
  serial_number: '시리얼 번호', hospital_name: '병원명', hospital_dept: '부서', dealer_code: '대리점', contact_person: '담당자', contact_phone: '연락처', email: '이메일',
  symptom: '증상', problem_description: '접수 내용', priority: '우선순위', remark: '비고', status: '상태',
  classification: '워런티 구분', cause_code: '대표증상원인', action_code: '대표처리구분',
  cause_analysis: '원인 분석', repair_info: '수리 결과', repair_period: '수리 기간', repair_cost: '수리비',
  reviewer: '검토자', inspector: '검수자', processing_date: '처리일', received_date: '접수일', quote_date: '견적일', region: '국내/해외',
  link_complaint: '고객불만 연계', complaint_ref: '고객불만 접수번호', complaint_summary: '고객불만 내용',
  patient_harm: '환자 위해 여부', reportable: '부작용 보고 대상', risk_basis: '판단 근거',
  mek_category: 'MEK 검토 구분', mek_doc_no: '문서번호', customer_request: '요청사항', medical_opinion: '의료진 의견',
  country_code: '국가코드', early_failure: '초도불량', ef_status: '초도불량 판정', ef_comment: '초도불량 판정 의견', replacement_serial: '교체 제품 S/N',
  link_mr: 'MR 연계', mr_ref: 'MR 번호', mr_summary: 'MR 내용',
  qa_status: 'QA 결재', qa_comment: 'QA 의견', file_urls: '사진/동영상',
}
const EMPTY_INTAKE = { hospital_name: '', contact_person: '', contact_phone: '', email: '', symptom: '', problem_description: '', priority: 'Medium', remark: '' }

// 📄 서비스 레포트 양식 번호 (한국어 양식 번호는 품질 문서 번호에 맞게 수정)
const REPORT_FORM_NO = { ko: 'MSF-820-002-KOR (Rev.00)', en: 'MSF-820-002-ENG (Rev.00)' } as const

// 🏢 서비스 레포트 하단 회사 정보 (출처: mek-ics.com 하단 정보)
const COMPANY_INFO = {
  ko: { name: '(주)멕아이씨에스', addr: '경기도 파주시 상지석길 21 (상지석동 653-33)', tel: '070-7119-2500', fax: '070-5052-5800', web: 'www.mek-ics.com' },
  en: { name: 'MEKICS Co., Ltd.', addr: '21, Sangjiseok-gil, Paju-si, Gyeonggi-do, Republic of Korea', tel: '+82-70-7119-2500', fax: '+82-70-5052-5800', web: 'www.mek-ics.com' },
} as const

// 🖨️ 서비스 레포트에 결재란(작성/검토/승인) 표시 여부 — QA 결재 기능 자체는 그대로 동작
const SHOW_REPORT_SIGN = false

// ✅ 품질보증그룹 결재 상태
const QA_STATUS: Record<string, { label: string; cls: string }> = {
  none:     { label: '결재 전',   cls: 'bg-slate-50 text-slate-500 border-slate-200' },
  pending:  { label: '검토 대기', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  reviewed: { label: '승인 대기', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  approved: { label: '승인 완료', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  rejected: { label: '반려',     cls: 'bg-rose-50 text-rose-700 border-rose-200' },
}
// 🚦 진행 상태: 접수 → 처리완료 → 검토 → 승인 중 어디까지 왔고, 다음에 누가 무엇을 하면 되는지
//  done = 끝난 단계 수 (0~4), next = 다음 할 일
const STAGES = ['접수', '처리완료', '검토', '승인'] as const
const stageOf = (c: any): { done: number; next: string; cls: string } => {
  const qa = c?.qa_status || 'none'
  if (qa === 'approved') return { done: 4, next: '모두 끝남', cls: 'text-emerald-700' }
  if (qa === 'rejected') return { done: 2, next: '접수자가 수정 후 다시 상신', cls: 'text-rose-700' }
  if (c?.status !== 'Closed') return { done: 1, next: '처리 결과 입력', cls: 'text-slate-600' }
  if (qa === 'reviewed') return { done: 3, next: '최종 승인 필요', cls: 'text-sky-700' }
  if (qa === 'pending') return { done: 2, next: '검토자 확인 필요', cls: 'text-amber-700' }
  return { done: 2, next: '결재 상신 필요', cls: 'text-slate-600' }
}

// 1. MSM 고장 원인 중분류 및 대표 처리 구분 매핑 (알파벳 순 정렬)
const CAUSE_CLASSIFICATIONS = [
  { code: 'A', label: '기타' },
  { code: 'B', label: '사용자부주의' },
  { code: 'C', label: '성능불만족' },
  { code: 'D', label: '악세서리불량' },
  { code: 'E', label: '증상재현안됨' },
  { code: 'F', label: '원자재불량' },
  { code: 'X', label: '미분류' },
]

const ACTION_CLASSIFICATIONS = [
  { code: 'PC00', label: '미결정' },
  { code: 'PC01', label: '부품교체' },
  { code: 'PC02', label: '사용자교육' },
  { code: 'PC03', label: '수리취소' },
  { code: 'PC04', label: '장비점검' },
  { code: 'PC05', label: '조정수리' },
  { code: 'PC06', label: '폐기' },
  { code: 'PC07', label: '장비교체' },
  { code: 'PC08', label: '소모품교체' },
]

// 2. 다운로드 센터 대상 제품군 및 카테고리 정의
const DOWNLOAD_PRODUCTS = ['HFT700', 'HFT750', 'MV2000 EVO5', 'MTV1000', 'MV50', 'MH100']
const SW_TYPES = ['Boot', 'Main', 'Pneumatic']
const MANUAL_TYPES = ['유저 매뉴얼', '서비스 매뉴얼', '퀵 매뉴얼']

// 초기 기본 다운로드 샘플 데이터
const INITIAL_DOWNLOAD_FILES = [
  // HFT700 SW
  { id: 1, product: 'HFT700', category: 'sw', type: 'Boot', version: 'v1.01.00', file_name: 'HFT700_Boot_v1.01.00.zip', file_url: '#', release_date: '2026-01-15', description: 'HFT700 최신 안정화 Bootloader' },
  { id: 2, product: 'HFT700', category: 'sw', type: 'Main', version: 'v1.05.00R21', file_name: 'HFT700_Main_v1.05.00R21.zip', file_url: '#', release_date: '2026-03-01', description: 'HFT700 Main Control Firmware' },
  { id: 3, product: 'HFT700', category: 'sw', type: 'Pneumatic', version: 'v1.05.00R23', file_name: 'HFT700_Pneumatic_v1.05.00R23.zip', file_url: '#', release_date: '2026-03-05', description: 'HFT700 유공압 모듈 펌웨어' },
  // HFT700 Manual
  { id: 4, product: 'HFT700', category: 'manual', type: '유저 매뉴얼', version: 'Rev.02', file_name: 'HFT700_User_Manual_KOR_Rev02.pdf', file_url: '#', release_date: '2026-02-10', description: 'HFT700 국문 사용 설명서' },
  { id: 5, product: 'HFT700', category: 'manual', type: '서비스 매뉴얼', version: 'Rev.01', file_name: 'HFT700_Service_Manual_ENG_Rev01.pdf', file_url: '#', release_date: '2026-02-12', description: 'HFT700 영문 정비 매뉴얼' },
  { id: 6, product: 'HFT700', category: 'manual', type: '퀵 매뉴얼', version: 'Rev.01', file_name: 'HFT700_Quick_Guide_Rev01.pdf', file_url: '#', release_date: '2026-02-15', description: 'HFT700 빠른 설치 및 작동 가이드' },

  // MV2000 EVO5 SW
  { id: 7, product: 'MV2000 EVO5', category: 'sw', type: 'Boot', version: 'v2.00.01', file_name: 'MV2000_EVO5_Boot_v2.00.01.zip', file_url: '#', release_date: '2026-01-20', description: 'MV2000 EVO5 시스템 부트' },
  { id: 8, product: 'MV2000 EVO5', category: 'sw', type: 'Main', version: 'v2.10.04R', file_name: 'MV2000_EVO5_Main_v2.10.04R.zip', file_url: '#', release_date: '2026-04-10', description: 'MV2000 EVO5 메인 SW' },
  { id: 9, product: 'MV2000 EVO5', category: 'sw', type: 'Pneumatic', version: 'v2.08.02R', file_name: 'MV2000_EVO5_Pneu_v2.08.02R.zip', file_url: '#', release_date: '2026-04-12', description: 'MV2000 EVO5 공압 제어 SW' },
  { id: 10, product: 'MV2000 EVO5', category: 'manual', type: '서비스 매뉴얼', version: 'Rev.03', file_name: 'MV2000_EVO5_Service_Manual_ISO.pdf', file_url: '#', release_date: '2026-03-20', description: 'MV2000 EVO5 ISO 공식 정비 서식' },

  // MTV1000 SW & Manual
  { id: 11, product: 'MTV1000', category: 'sw', type: 'Main', version: 'v1.08.00', file_name: 'MTV1000_Main_v1.08.00.zip', file_url: '#', release_date: '2026-02-28', description: 'MTV1000 이동형 인공호흡기 최신 SW' },
  { id: 12, product: 'MTV1000', category: 'manual', type: '유저 매뉴얼', version: 'Rev.01', file_name: 'MTV1000_User_Manual_ENG.pdf', file_url: '#', release_date: '2026-01-10', description: 'MTV1000 User Manual (Global)' },
]

// 3. 주문코드 매핑
const ORDER_CODE_MAP: Record<string, string> = {
  "MB0019_09": "상품", "MA0115_01": "서비스", "AR0110_00": "상품", "PG0305_00": "상품", "MA0420_00": "상품",
  "PG0330_02": "상품", "MA0335_04": "서비스", "MV0030_09": "제품", "AG0035_00": "OPTION", "PG0092_00": "서비스",
  "AF0094_01": "서비스", "114143": "MH100", "12518": "MV2000", "140404040": "상품", "AB0001_00": "서비스",
  "AB0002_00": "서비스", "AB0003_00": "서비스", "AB0004_00": "서비스", "AB0005_00": "서비스", "AB0005_01": "서비스",
  "AB0006_00": "서비스", "AB0006_01": "서비스", "AB0007_00": "서비스", "AB0008_00": "서비스", "AB0009_00": "서비스",
  "AB0010_00": "서비스", "AB0011_00": "서비스", "AB0012_00": "서비스", "AB0014_00": "서비스", "AB0016_00": "서비스",
  "AB0016_01": "서비스", "AB0017_00": "서비스", "AB0019_00": "서비스", "AB0020_00": "서비스", "AB0021_01": "서비스",
  "AB0022_00": "서비스", "AB0022_01": "서비스", "AB0022_02": "서비스", "AB0023_00": "서비스", "AB0024_00": "서비스",
  "AB0024_01": "서비스", "AB0024_02": "서비스", "AB0024_03": "서비스", "AB0024_04": "서비스", "AB0028_00": "서비스",
  "AB0028_01": "서비스", "AB0029_00": "서비스", "AB0030_00": "서비스", "AB0030_01": "서비스", "AB0033_00": "서비스",
  "AB0034_00": "서비스", "AB0035_00": "서비스", "AB0036_00": "서비스", "AB0038_00": "서비스", "AB0039_00": "서비스",
  "AB0040_00": "서비스", "AB0041_00": "서비스", "AB0043_00": "서비스", "AB0044_00": "서비스", "AB0045_00": "서비스",
  "AB0045_02": "서비스", "AB0046_00": "서비스", "AB0046_01": "서비스", "AB0047_00": "서비스", "AB0048_00": "서비스",
  "AB0049_00": "서비스", "AB0050_00": "서비스", "AB0052_00": "서비스", "AB0054_00": "서비스", "AB0058_00": "서비스",
  "AB0058_01": "서비스", "AB0058_02": "서비스", "AB0059_00": "서비스", "AB0060_00": "서비스", "AB0062_00": "서비스",
  "AB0063_00": "상품", "AB0064_02": "상품", "AB0064_03": "상품", "AB0069_01": "서비스", "AB0070_00": "서비스",
  "AB0070_01": "서비스", "AB0072_00": "서비스", "AB0074_00": "상품", "AB0074_01": "상품", "AB0074_02": "상품",
  "AB0074_03": "상품", "AB0074_04": "상품", "AB0074_05": "상품", "AB0081_00": "상품", "AB0085_01": "서비스",
  "AB0090_00": "서비스", "AB0091_00": "서비스", "AB0092_00": "서비스", "AB0093_00": "서비스", "AB0105_10": "상품",
  "AB0113_00": "상품", "AB0118_00": "서비스", "AC0004_01": "서비스", "AC0005_00": "상품", "AC0006_01": "상품",
  "AC0006_02": "상품", "AC0006_03": "상품", "AC0007_00": "상품", "AC0007_01": "상품", "AC0008_00": "상품",
  "AC0010_00": "서비스", "AC0011_00": "서비스", "AC0016_00": "서비스", "AC0017_00": "서비스", "AC0026_00": "상품",
  "AC0026_01": "상품", "AC0026_02": "상품", "AC0027_01": "서비스", "AC0027_02": "서비스", "AC0029_00": "서비스",
  "AC0035_00": "서비스", "AC0044_01": "서비스", "AC0046_01": "서비스", "AC0052_00": "상품", "AC0052_01": "상품",
  "AC0053_00": "상품", "AC0054_00": "상품", "AC0057_00": "서비스", "AC0065_00": "서비스", "AC0066_00": "서비스",
  "AC0067_00": "서비스", "AC0068_00": "서비스", "AC0069_00": "서비스", "AC0070_00": "서비스", "AC0071_00": "서비스",
  "AC0072_00": "서비스", "AC0073_00": "서비스", "AC0075_00": "서비스", "AC0076_00": "서비스", "AC0077_00": "서비스",
  "AC0079_01": "서비스", "AC0081_00": "서비스", "AC0082_00": "서비스", "AC0083_00": "서비스", "AC0085_00": "서비스",
  "AC0086_00": "서비스", "AC0087_00": "서비스", "AC0093_00": "서비스", "AC0097_00": "상품", "AC0098_00": "상품",
  "AC0099_00": "상품", "AC0100_00": "상품", "AC0101_00": "상품", "AC0102_00": "상품", "AC0105_00": "상품",
  "AC0106_00": "상품", "AC0107_00": "상품", "AC0108_00": "상품", "AC0109_00": "상품", "AC0111_00": "상품",
  "AC0114_00": "상품", "AC0114_01": "상품", "AC0115_00": "서비스", "AC0117_00": "상품", "AC0118_00": "상품",
  "AC0120_00": "상품", "AC0121_00": "서비스", "AC0122_00": "상품", "AC0124_00": "상품", "AC0126_00": "상품",
  "AC0127_00": "상품", "AC0128_00": "상품", "AC0131_00": "상품", "AC0132_00": "상품", "AC0133_00": "상품",
  "AC0138_00": "서비스", "AC0138_01": "서비스", "AC0138_02": "서비스", "AC0138_03": "서비스", "AC0140_00": "상품",
  "AC0144_00": "상품", "AC0144_01": "상품", "AC0145_00": "상품", "AC0145_01": "상품", "AC0145_02": "상품",
  "AC0147_00": "서비스", "AC0152_00": "서비스", "AC0157_00": "상품", "AC0157_01": "서비스", "AC0158_00": "상품",
  "AC0160_00": "상품", "AC0166_00": "서비스", "AC0167_00": "서비스", "AC0183_00": "상품", "AC0185_00": "상품",
  "AC0186_00": "상품", "AC0188_00": "상품", "AC0191_00": "서비스", "AC0193_00": "상품", "AC0200_00": "상품",
  "AC0201_00": "서비스", "AC0202_00": "서비스", "AC0203_00": "서비스", "AC0204_00": "서비스", "AC0207_00": "상품",
  "AC0212_00": "상품", "AC0212_01": "상품", "AC0218_00": "서비스", "AC0220_00": "서비스", "AC0229_00": "서비스",
  "AC0230_00": "서비스", "AC0231_00": "서비스", "AC0232_00": "서비스", "AC0234_00": "서비스", "AC0236_00": "서비스",
  "AC0237_00": "서비스", "AC0238_00": "서비스", "AC0240_00": "상품", "AC0250_00": "서비스", "AC0251_00": "서비스",
  "AC0258_00": "상품", "AC0284_00": "상품", "AC0286_00": "상품", "AC0338_00": "서비스", "AC0340_00": "상품",
  "AD0001_00": "서비스", "AD0002_00": "서비스", "AD0003_00": "서비스", "AD0004_00": "서비스", "AD0004_01": "서비스",
  "AD0005_00": "서비스", "AD0006_00": "서비스", "AD0007_00": "서비스", "AD0008_00": "서비스", "AD0008_01": "서비스",
  "AD0009_00": "서비스", "AD0009_01": "서비스", "AD0010_00": "서비스", "AD0011_00": "서비스", "AD0012_00": "서비스",
  "AD0013_00": "서비스", "AD0014_00": "서비스", "AD0015_00": "서비스", "AD0015_01": "서비스", "AD0017_00": "서비스",
  "AD0018_00": "서비스", "AD0019_00": "서비스", "AD0020_00": "서비스", "AE0001_00": "서비스", "AE0004_00": "서비스",
  "AE0005_00": "서비스", "AE0006_00": "서비스", "AE0007_00": "서비스", "AE0009_01": "서비스", "AE0010_00": "서비스",
  "AE0010_01": "서비스", "AE0011_00": "서비스", "AE0012_00": "서비스", "AE0013_01": "서비스", "AE0014_01": "서비스",
  "AE0015_01": "서비스", "AE0016_01": "서비스", "AE0017_01": "서비스", "AE0018_01": "서비스", "AE0019_01": "서비스",
  "AE0020_00": "서비스", "AE0021_00": "서비스", "AE0026_00": "서비스", "AE0027_00": "서비스", "AE0030_01": "서비스",
  "AE0032_00": "서비스", "AE0033_00": "서비스", "AE0034_00": "서비스", "AE0038_00": "서비스", "AE0048_00": "서비스",
  "AE0050_00": "서비스", "AE0051_00": "서비스", "AE0051_01": "서비스", "AE0051_02": "서비스", "AE0052_00": "서비스",
  "AE0052_02": "서비스", "AE0054_00": "서비스", "AE0055_00": "서비스", "AE0057_00": "서비스", "AE0058_00": "서비스",
  "AE0059_00": "서비스", "AE0061_00": "서비스", "AE0063_00": "서비스", "AE0064_00": "서비스", "AE0064_01": "SKD",
  "AE0065_00": "서비스", "AE0065_01": "SKD", "AE0066_00": "서비스", "AE0067_00": "서비스", "AE0068_02": "SKD",
  "AE0068_03": "서비스", "AE0069_00": "서비스", "AE0069_01": "SKD", "AE0070_00": "서비스", "AE0070_01": "SKD",
  "AE0071_00": "서비스", "AE0074_00": "서비스", "AE0076_02": "서비스", "AE0079_00": "서비스", "AE0086_00": "서비스",
  "AE0089_00": "서비스", "AE0092_00": "서비스", "AE0093_01": "서비스", "AE0094_00": "서비스", "AE0095_01": "서비스",
  "AE0096_00": "서비스", "AE0096_01": "서비스", "AE0097_00": "서비스", "AE0097_01": "서비스", "AE0098_00": "서비스",
  "AE0098_01": "서비스", "AE0099_00": "서비스", "AE0099_01": "서비스", "AE0100_00": "서비스", "AE0100_01": "서비스",
  "AE0101_00": "서비스", "AE0101_01": "서비스", "AE0102_00": "서비스", "AE0103_00": "서비스", "AE0104_00": "서비스",
  "AE0104_01": "서비스", "AE0105_00": "서비스", "AE0105_01": "서비스", "AE0106_00": "서비스", "AE0107_00": "서비스",
  "AE0108_00": "서비스", "AE0110_01": "서비스", "AE0111_00": "서비스", "AE0112_00": "서비스", "AE0113_00": "서비스",
  "AE0113_01": "서비스", "AE0114_00": "서비스", "AE0114_01": "서비스", "AE0115_00": "서비스", "AE0116_00": "서비스",
  "AE0119_01": "서비스", "AE0123_00": "서비스", "AE0123_01": "서비스", "AE0124_01": "서비스", "AE0125_01": "서비스",
  "AE0126_01": "서비스", "AE0127_00": "서비스", "AE0128_01": "서비스", "AE0129_01": "서비스", "AE0130_00": "서비스",
  "AE0132_01": "서비스", "AE0133_00": "서비스", "AE0134_01": "서비스", "AE0135_00": "서비스", "AE0136_00": "서비스",
  "AE0137_00": "서비스", "AE0138_01": "서비스", "AE0139_01": "서비스", "AE0140_01": "서비스", "AE0140_02": "서비스",
  "AE0141_00": "서비스", "AE0142_00": "서비스", "AE0142_01": "서비스", "AE0143_00": "서비스", "AE0143_01": "서비스",
  "AE0168_03": "서비스", "AE0169_00": "서비스", "AE0170_02": "서비스", "AE0171_00": "서비스", "AF0001_00": "서비스",
  "AF0028_01": "서비스", "AF0032_00": "서비스", "AF0038_02": "서비스", "AF0040_01": "서비스", "AF0040_02": "서비스",
  "AF0041_00": "서비스", "AF0043_01": "서비스", "AF0052_02": "서비스", "AF0058_02": "서비스", "AF0059_00": "서비스",
  "AF0067_01": "서비스", "AF0069_00": "서비스", "AF0083_00": "서비스", "AF0084_00": "상품", "AF0095_01": "서비스",
  "AF0121_00": "서비스", "AF0132_00": "서비스", "AF0132_01": "서비스", "AF0132_02": "서비스", "AF0137_01": "서비스",
  "AG0001_00": "서비스", "AG0002_00": "서비스", "AG0003_02": "기타", "AG0006_00": "OPTION", "AG0007_00": "OPTION",
  "AG0008_00": "OPTION", "AG0009_00": "OPTION", "AG0010_00": "OPTION", "AG0011_00": "OPTION", "AG0012_00": "OPTION",
  "AG0013_00": "OPTION", "AG0014_00": "OPTION", "AG0015_00": "OPTION", "AG0015_01": "OPTION", "AG0018_00": "OPTION",
  "AG0029_00": "OPTION", "AG0020_00": "기타", "AG0020_01": "운송비", "AG0021_00": "상품", "AG0022_00": "상품",
  "AG0023_00": "OPTION", "AG0024_00": "OPTION", "AG0025_00": "기타", "AG0026_00": "기타", "AG0028_00": "운송비",
  "MA0002_00": "서비스", "MA0003_00": "서비스", "MA0025_01": "서비스", "MA0025_04": "서비스", "MV0028_00": "MV2000",
  "MV0030_00": "MV50", "PG0001_00": "상품", "PG0001_07": "상품", "PG0023_02": "상품", "PG0027_02": "상품", "PG0141_01": "상품"
}

const KNOWN_ITEM_TYPES = new Set(['제품', '상품', '서비스', ...Object.values(ORDER_CODE_MAP)])
const getItemTypeByOrderCode = (orderCode: string, fallbackType: string) => {
  const code = String(orderCode || '').trim().toUpperCase()
  if (ORDER_CODE_MAP[code]) return ORDER_CODE_MAP[code]
  // OMEGA '비고'에는 주소·메모가 들어오기도 하므로, 아는 구분값일 때만 사용 (긴 비고 때문에 저장이 실패하던 문제 방지)
  const fb = String(fallbackType || '').trim()
  return KNOWN_ITEM_TYPES.has(fb) ? fb : '제품'
}

const getModelFromSN = (sn: string, originalModel?: string) => {
  const s = String(sn).toUpperCase()
  if (s.includes('MTV1K')) return 'MTV1000'
  if (s.includes('MV2000')) return 'MV2000 EVO5'
  if (s.includes('MV50')) return 'MV50'
  if (s.includes('MH100')) return 'MH100'
  if (s.includes('HFT700')) return 'HFT700'
  if (s.includes('HFT750')) return 'HFT750'
  if (originalModel && originalModel !== 'nan' && !originalModel.includes('자동등록')) return originalModel
  return 'MEK-ICS Ventilator'
}

export default function Dashboard() {
  const { t, lang } = useLang()
  // 레포트 인쇄 양식: 한국어 모드 → 한국어, 영어 모드 → 영어
  const R = (en: string, ko: string) => (lang === 'ko' ? ko : en)
  const [isMounted, setIsMounted] = useState(false)
  const [session, setSession] = useState<any>(null)
  
  const [loginEmail, setLoginEmail] = useState('')
  const [loginPassword, setLoginPassword] = useState('')
  const [loginError, setLoginError] = useState('')
  const [authLoading, setAuthLoading] = useState(false)
  const [rememberMe, setRememberMe] = useState(false)

  const [activeTab, setActiveTab] = useState<'home' | 'dealerhome' | 'production' | 'sales' | 'analysis' | 'service' | 'complaints' | 'mr' | 'install' | 'dealers' | 'warranty' | 'downloads' | 'myequip' | 'tradein' | 'pricelist' | 'exploded'>('home')

  const [navOpen, setNavOpen] = useState(false)   // 모바일: 왼쪽 메뉴 열기/닫기
  const [myDealerInfo, setMyDealerInfo] = useState<{ code: string; name: string; country: string; region: string; handled_models: string[] } | null>(null)   // 대리점 계정: 내 대리점
  const [myEquipQuery, setMyEquipQuery] = useState('')
  const [installEditor, setInstallEditor] = useState<{ initial?: Installation | null; sn?: string } | null>(null)
  const [installReload, setInstallReload] = useState(0)

  const [equipments, setEquipments] = useState<any[]>([])
  const [allServiceCases, setAllServiceCases] = useState<any[]>([])
  const [salesRecords, setSalesRecords] = useState<any[]>([])
  const [mktLines, setMktLines] = useState<any[]>([])   // 마케팅팀 매출 DB (sales_lines) — 대시보드 서비스 매출용
  // 매출 DB 다시 읽기 (처음 로딩 + 매출 엑셀 업로드 직후 → 종합 대시보드에 바로 반영)
  const reloadMktLines = async () => {
    try {
      const ml = await fetchAll((f, t) => supabase.from('sales_lines').select('sales_date, sales_month, customer_name, item_name, item_code, item_type, region, trade_type, dept, amount_krw').order('id').range(f, t))
      setMktLines(ml)
    } catch { /* 매출 DB 미업로드 시 무시 */ }
  }
  // 시리얼 → 장비/매출 빠른 조회 (목록마다 2만 대를 훑지 않도록)
  const eqBySn = useMemo(() => new Map<string, any>(equipments.map((e: any) => [e.serial_number, e])), [equipments])
  const salesBySn = useMemo(() => { const m = new Map<string, any>(); for (const r of salesRecords) if (r.serial_number && !m.has(r.serial_number)) m.set(r.serial_number, r); return m }, [salesRecords])
  const [bgLoading, setBgLoading] = useState(false)   // 생산·매출 데이터 뒤에서 불러오는 중
  const [salesView, setSalesView] = useState<'analysis' | 'records'>('analysis')   // 매출 분석 / 시리얼별 판매 내역
  const [loading, setLoading] = useState(true)

  const [attachedFiles, setAttachedFiles] = useState<File[]>([])
  const [uploadingFiles, setUploadingFiles] = useState(false)
  
  const [prodSearch, setProdSearch] = useState('')
  const [prodFamily, setProdFamily] = useState('all')
  const [prodYear, setProdYear] = useState('all')
  const [prodModel, setProdModel] = useState('all')
  const [prodShip, setProdShip] = useState<'all' | 'shipped' | 'stock' | 'nodata'>('all')
  const [dealers, setDealers] = useState<Record<string, string>>({})
  const [dealerCountries, setDealerCountries] = useState<Record<string, string>>({})   // 거래처 코드 → 3자리 국가코드
  const [dealerRegions, setDealerRegions] = useState<Record<string, string>>({})   // 거래처 코드 → 'domestic' | 'overseas'
  // LOT / 버전 역추적
  const [salesSearch, setSalesSearch] = useState('')

  // 📅 매출이력 전용 검색/필터 상태
  const [salesStartDate, setSalesStartDate] = useState(`${new Date().getFullYear()}-01-01`)   // 기본: 올해
  const [salesEndDate, setSalesEndDate] = useState(`${new Date().getFullYear()}-12-31`)
  const [salesMarketFilter, setSalesMarketFilter] = useState<'all' | '국내' | '해외'>('all')
  const [salesManagerFilter, setSalesManagerFilter] = useState('all')

  // 📥 다운로드 센터 전용 상태 (하위 폴더 구분)
  const [downloadSubTab, setDownloadSubTab] = useState<'sw' | 'manual'>('sw') // 'sw' (Software Download) | 'manual' (Manual Download)
  const [downloadFiles, setDownloadFiles] = useState<any[]>([])
  const [selectedDownloadProduct, setSelectedDownloadProduct] = useState<string>('all')
  const [downloadSearch, setDownloadSearch] = useState('')
  const [showUploadDownloadModal, setShowUploadDownloadModal] = useState(false)

  // 신규 다운로드 파일 업로드 폼
  const [downloadUploadForm, setDownloadUploadForm] = useState({
    product: 'HFT700',
    category: 'sw', // 'sw' | 'manual'
    type: 'Main', // Boot, Main, Pneumatic / 유저 매뉴얼, 서비스 매뉴얼, 퀵 매뉴얼
    version: 'v1.0.0',
    description: '',
  })
  const [uploadingDownloadFile, setUploadingDownloadFile] = useState<File | null>(null)

  const [serialQuery, setSerialQuery] = useState('')
  const [searchResult, setSearchResult] = useState<any>(null)
  const [searchError, setSearchError] = useState(false)

  const [uploading, setUploading] = useState(false)
  const [uploadReport, setUploadReport] = useState<{
    show: boolean, type: string, total: number, inserted: number, duplicates: string[]
  }>({ show: false, type: '', total: 0, inserted: 0, duplicates: [] })

  const [showNewServiceModal, setShowNewServiceModal] = useState(false)
  const [newServiceSn, setNewServiceSn] = useState('')
  const [findByHospital, setFindByHospital] = useState(false)   // 🏥 신규 접수: 병원으로 장비 찾기
  const [dealersView, setDealersView] = useState<'dealers' | 'hospitals'>('dealers')
  const [autoFetchedInfo, setAutoFetchedInfo] = useState<{
    hospital_name: string; product_model: string; isWarrantyIn: boolean; sales_date?: string; shipment_date?: string; dealer_code?: string | null; warranty_end?: string; warranty_basis?: 'install' | 'shipment' | 'serial' | 'manufacture'; warranty_unknown?: boolean
  }>({ hospital_name: '', product_model: '', isWarrantyIn: true })

  const [serviceForm, setServiceForm] = useState({
    hospital_name: '', hospital_id: null as string | null, hospital_dept: '', hospital_manual: false, contact_person: '', contact_phone: '', email: '',
    symptom: '', problem_description: '', priority: 'Medium', classification: 'warranty in',
    cause_code: 'X', action_code: 'PC00', remark: '', region: '' as '' | 'domestic' | 'overseas', dealer_code: '',
    country_code: '', mek_category: 'service', mek_doc_no: '', customer_request: '', medical_opinion: '', received_date: '', quote_date: '',
    // 현장에서 바로 처리한 경우: 처리 결과까지 함께 등록
    withResult: false, cause_analysis: '', repair_info: '', repair_period: '', processing_date: '', repair_cost: '', inspector: '', submitQa: true,
  })

  // 👤 로그인 사용자 역할 (품질보증그룹 결재 권한 판단용)
  const [myRole, setMyRole] = useState<string | null>(null)
  const [myName, setMyName] = useState('')
  const [myLevel, setMyLevel] = useState<'none' | 'review' | 'final'>('none')
  const [myPosition, setMyPosition] = useState('')
  const [myDept, setMyDept] = useState('')
  const [mrDoc, setMrDoc] = useState<LinkedDoc | null>(null)   // 📝 MR 웹 양식
  const isDealer = !!myRole && myRole.startsWith('dealer_')   // 대리점 계정: 서비스 / 워런티 / 다운로드만
  // 관리자(hq_admin)는 마스터 권한: 최종 승인권자와 같게
  // 👁️ 계정별 메뉴 숨김 (관리자 설정에서 지정). 규칙은 lib/menus.ts
  const [menuHidden, setMenuHidden] = useState<string[]>([])
  const [menuGranted, setMenuGranted] = useState<string[]>([])
  const canMenu = (key: string) => { const m = MENUS.find(x => x.key === key); return !m || !myRole || !['none', 'off'].includes(menuState(m, myRole, menuHidden, menuGranted)) }
  const canSeeSales = !!myRole && canMenu('sales')   // 💰 매출 조회: 관리자 + 관리자가 허용한 본사 계정 (DB 권한도 동일). 업로드·수정은 관리자만
  const isQaApprover = myLevel === 'review' || myLevel === 'final' || myRole === 'hq_admin'   // 결재 권한 (관리자 설정에서 계정별 지정)
  const isFinalApprover = myLevel === 'final' || myRole === 'hq_admin'                        // 최종 승인 (그룹장 / 팀장 / 관리자)
  // 결재 가능한 상태: 팀원 = 결재 대기, 그룹장/팀장 = 결재 대기 + 검토 완료
  const canActOn = (st?: string) => st === 'pending' || (isFinalApprover && st === 'reviewed')
  // 일괄 결재 체크 가능: 결재 대기 + 아직 상신 전(미상신/반려) — 상신 전 건은 결재권자가 상신과 동시에 결재
  // 결재는 처리완료(Closed) 건만 — 접수 상태는 체크 불가
  const canBulkSelect = (st?: string, status?: string) => (status === 'Closed' || myRole === 'hq_admin') && (canActOn(st) || !st || st === 'none' || st === 'rejected')
  // 레포트 서명란 (이름 / 직책 / 서명 이미지)
  const [sigCards, setSigCards] = useState<Record<string, { full_name: string; name_en?: string | null; position: string | null; signature: string | null }>>({})
  const [reportWide, setReportWide] = useState(false)

  // 🔗 연계 구분 + ✅ QA 결재
  const [caseDateFrom, setCaseDateFrom] = useState('')   // 서비스 목록 기간 필터 (접수일)
  const [caseDateTo, setCaseDateTo] = useState('')
  const [caseSortAsc, setCaseSortAsc] = useState(false)  // 접수일 정렬 (기본: 최신순)
  const [caseSearch, setCaseSearch] = useState('')   // 서비스 목록 검색 (접수번호 / 시리얼 / 병원 / 증상 / 연계번호)
  const [qaFilter, setQaFilter] = useState<'all' | 'none' | 'pending' | 'reviewed' | 'rejected' | 'approved'>('all')
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'closed'>('all')   // 처리 상태 필터 (처리 중 = Closed 아닌 건)
  const [qaForm, setQaForm] = useState<LinkFields & { qa_comment: string }>({ ...EMPTY_LINK, qa_comment: '' })
  const [qaSaving, setQaSaving] = useState(false)
  const [riskForm, setRiskForm] = useState<{ patient_harm: string; reportable: string; risk_basis: string }>({ patient_harm: '', reportable: '', risk_basis: '' })
  // ✏️ 레포트 양식에서 직접 수정
  const [editMode, setEditMode] = useState(false)
  const [ef, setEf] = useState<any>({})
  const [efOrig, setEfOrig] = useState<any>({})
  const [mediaBusy, setMediaBusy] = useState(false)
  const [copiedFrom, setCopiedFrom] = useState<string | null>(null)   // 📋 복사해서 새 접수: 원본 접수번호
  const [newMediaLinks, setNewMediaLinks] = useState('')   // 신규 접수: 동영상/파일 링크 (한 줄에 하나)   // 수정 전 값 (변경 여부 비교용)
  // 📎 고객불만 / MR 문서 + 연계
  const [linkedDocs, setLinkedDocs] = useState<LinkedDoc[]>([])
  const [linkCounts, setLinkCounts] = useState<Record<string, number>>({})
  const [commentCounts, setCommentCounts] = useState<Record<string, number>>({})   // 💬 건별 댓글 수
  const [caseDocIds, setCaseDocIds] = useState<string[]>([])
  const [newLinkIds, setNewLinkIds] = useState<string[]>([])
  const [docViewer, setDocViewer] = useState<LinkedDoc | null>(null)
  const [docEditor, setDocEditor] = useState<{ initial?: LinkedDoc | null; target: 'case' | 'new' | 'none' } | null>(null)
  // 📣 고객불만 (대리점 접수 가능) / MR 분리
  const [complaintViewer, setComplaintViewer] = useState<LinkedDoc | null>(null)
  const [complaintEditor, setComplaintEditor] = useState<{ initial?: LinkedDoc | null } | null>(null)
  const [relCounts, setRelCounts] = useState<{ byComplaint: Record<string, number>; byMr: Record<string, number> }>({ byComplaint: {}, byMr: {} })
  const complaintDocs = linkedDocs.filter(d => d.doc_type === 'complaint')
  const mrDocs = linkedDocs.filter(d => d.doc_type === 'mr')
  // ☑️ QA 일괄 결재 선택
  const [selectedCaseIds, setSelectedCaseIds] = useState<string[]>([])
  // ✏️ 접수 내용 수정 + 📝 수정 이력
  const [caseHistory, setCaseHistory] = useState<any[]>([])
  const [profileList, setProfileList] = useState<any[]>([])
  // 이름 표시: 한국어 → 한글 이름, EN → 영문 이름
  const userNames = useMemo<Record<string, string>>(() => Object.fromEntries(profileList.map((x: any) => [x.user_id, pickName(x, lang)])), [profileList, lang])
  const [myProfile, setMyProfile] = useState<any>(null)
  const myDisplay = myProfile ? `${pickName(myProfile, lang)}${pickPosition(myProfile.position, lang) ? ' ' + pickPosition(myProfile.position, lang) : ''}` : ''
  const whoName = (uid?: string | null) => (uid && (userNames[uid] || (sigCards[uid] ? pickName(sigCards[uid], lang) : ''))) || (uid ? uid.slice(0, 8) : '-')
  const fmtDT = (v?: string | null) => v ? new Date(v).toLocaleString('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '-'

  const [reportModalCase, setSelectedReportCase] = useState<any>(null)
  // 🖨️ 서비스 레포트가 열려 있는 동안에는 인쇄 시 레포트만 출력 (뒤 화면 제외)
  useEffect(() => {
    if (!reportModalCase) return
    document.body.classList.add('print-report')
    return () => document.body.classList.remove('print-report')
  }, [reportModalCase])
  const [reportEditForm, setReportEditForm] = useState({
    reviewer: '', reviewer_date: new Date().toISOString().slice(0, 10),
    classification: 'warranty in', cause_code: 'X', action_code: 'PC00', cause_analysis: '', repair_info: '',
    repair_period: '', repair_cost: 0, inspector: '', processing_date: new Date().toISOString().slice(0, 10)
  })

  // 탭 및 팝업 모달 상태
  const [agencyTab, setAgencyTab] = useState<'domestic' | 'overseas'>('domestic')
  const [issueTab, setIssueTab] = useState<'domestic' | 'overseas'>('domestic')
  const [agencyModal, setAgencyModal] = useState<{ name: string; records: any[] } | null>(null)
  const [issueCasesModal, setIssueCasesModal] = useState<{ title: string; cases: any[] } | null>(null)

  const prodFileInputRef = useRef<HTMLInputElement>(null)
  const salesFileInputRef = useRef<HTMLInputElement>(null)

  const currentYear = new Date().getFullYear().toString()

useEffect(() => {
    setIsMounted(true)
    
    // 브라우저에 저장된 로그인 정보 자동 복원
    // 보안: 예전에 저장된 비밀번호가 남아 있으면 삭제 (비밀번호는 브라우저에 저장하지 않음)
    localStorage.removeItem('mek_saved_password')
    const savedEmail = localStorage.getItem('mek_saved_email')
    if (savedEmail) {
      setLoginEmail(savedEmail)
      setRememberMe(true)
    }

    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session)
      if (session) loadAllData()
    })

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session)
      if (session) loadAllData()
    })

    return () => subscription.unsubscribe()
  }, [])

  // 📧 알림 메일의 '포털에서 보기' 링크 (?case=서비스건ID) → 로그인 후 해당 레포트 바로 열기
  const [pendingCaseId, setPendingCaseId] = useState<string | null>(null)
  const [pendingDocId, setPendingDocId] = useState<string | null>(null)
  useEffect(() => {
    const q = new URLSearchParams(window.location.search)
    if (q.get('case')) setPendingCaseId(q.get('case'))
    if (q.get('doc')) setPendingDocId(q.get('doc'))
  }, [])
  // 📧 고객불만 / MR 알림 메일의 '포털에서 보기' (?doc=문서ID) → 해당 문서 바로 열기
  useEffect(() => {
    if (!pendingDocId || !session || loading) return
    const id = pendingDocId
    setPendingDocId(null)
    window.history.replaceState(null, '', window.location.pathname)
    supabase.from('linked_docs').select('*').eq('id', id).maybeSingle().then(({ data }) => {
      if (!data) return
      if ((data as any).doc_type === 'mr') { setActiveTab('mr'); setMrDoc(data as LinkedDoc) }
      else { setActiveTab('complaints'); setComplaintViewer(data as LinkedDoc) }
    })
  }, [pendingDocId, session, loading])
  useEffect(() => {
    if (!pendingCaseId || !session || loading) return
    const id = pendingCaseId
    setPendingCaseId(null)
    window.history.replaceState(null, '', window.location.pathname)
    setActiveTab('service')
    openCaseById(id)
  }, [pendingCaseId, session, loading])

  // --- 🔍 생산이력: 제품군 → 모델명 → 연도 → 출고상태 → 검색어 (서버에서 50대씩 조회) ---
  // 제품군은 회사 홈페이지 Products 분류 기준
  const PRODUCT_FAMILIES: Record<string, string[]> = {
    'Respiratory Care': ['HFT500', 'HFT700', 'HFT750', 'HFT751'],
    'Critical Ventilation': ['MV50', 'MV2000 EVO5', 'MTV1000'],
    'Patient Monitor': ['MP10', 'MP12', 'MP800', 'MP1000NT Plus', 'MP1300'],
    'Pulse Oximeter': ['MP110P'],
    'Humidifier': ['MH100'],
  }
  const PROD_PAGE = 50
  const [prodPage, setProdPage] = useState(0)
  const [prodRows, setProdRows] = useState<any[]>([])
  const [prodTotal, setProdTotal] = useState(0)
  const [prodLoading, setProdLoading] = useState(false)
  const [prodQ, setProdQ] = useState('')                 // 입력 후 0.3초 뒤 반영되는 검색어
  const [prodStats, setProdStats] = useState<{ model_name: string | null; yr: number | null; cnt: number }[]>([])
  const [prodReload, setProdReload] = useState(0)
  useEffect(() => { const h = setTimeout(() => { setProdQ(prodSearch.trim()); setProdPage(0) }, 300); return () => clearTimeout(h) }, [prodSearch])
  useEffect(() => {
    if (activeTab !== 'production' || !session) return
    supabase.from('equipment_model_year_stats').select('*').then(({ data }) => setProdStats(data || []))
  }, [activeTab, session, prodReload])
  const prodModelsFilter = prodModel !== 'all' ? [prodModel] : prodFamily !== 'all' ? PRODUCT_FAMILIES[prodFamily] : null
  // 필터 조건을 쿼리에 적용 (시리얼 · 출고처만 검색)
  const applyProdFilters = (qb: any) => {
    if (prodModelsFilter) qb = qb.in('model_name', prodModelsFilter)
    if (prodYear !== 'all') qb = qb.gte('manufacture_date', `${prodYear}-01-01`).lt('manufacture_date', `${Number(prodYear) + 1}-01-01`)
    if (prodShip === 'shipped') qb = qb.not('dealer_code', 'is', null)
    if (prodShip === 'stock') qb = qb.eq('in_stock', true)
    if (prodShip === 'nodata') qb = qb.is('dealer_code', null).or('in_stock.is.null,in_stock.eq.false')
    const q = prodQ.replace(/[%_,()*"]/g, '').trim()
    if (q) {
      const like = `%${q}%`
      const codes = Object.entries(dealers).filter(([, name]) => String(name || '').toLowerCase().includes(q.toLowerCase())).map(([c]) => c).slice(0, 100)
      const ors = [`serial_number.ilike.${like}`, `dealer_code.ilike.${like}`]
      if (codes.length) ors.push(`dealer_code.in.(${codes.map(c => `"${c}"`).join(',')})`)
      qb = qb.or(ors.join(','))
    }
    return qb.order('manufacture_date', { ascending: false, nullsFirst: false }).order('serial_number')
  }
  const PROD_COLS = 'serial_number, model_name, manufacture_date, dealer_code, shipment_date, board_info, sw_version, status, in_stock'
  useEffect(() => {
    if (activeTab !== 'production' || !session) return
    let cancelled = false
    ;(async () => {
      setProdLoading(true)
      const from = prodPage * PROD_PAGE
      const { data, count, error } = await applyProdFilters(supabase.from('equipments').select(PROD_COLS, { count: 'exact' })).range(from, from + PROD_PAGE - 1)
      if (cancelled) return
      if (error) alert(`생산이력 조회 실패: ${error.message}`)
      setProdRows(((data || []) as any[]).map(eq => ({ ...eq, model_name: getModelFromSN(eq.serial_number, eq.model_name) })))
      setProdTotal(count || 0)
      setProdLoading(false)
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, session, prodFamily, prodModel, prodYear, prodShip, prodQ, prodPage, prodReload, dealers])
  const exportProdExcel = async () => {
    if (prodTotal > 20000) return alert(t('20,000대 이하로 조건을 좁혀 주세요.'))
    const rows = await fetchAll((f, tt) => applyProdFilters(supabase.from('equipments').select(PROD_COLS)).range(f, tt))
    const ws = XLSX.utils.json_to_sheet((rows as any[]).map(r => ({
      SN: r.serial_number, Model: r.model_name, 생산일자: r.manufacture_date, 출고처코드: r.dealer_code || '',
      출고처: r.dealer_code ? (dealers[r.dealer_code] || '') : '', 출고일: r.shipment_date || '', 상태: r.status, 'HW/SW 사양': [r.board_info, r.sw_version].filter(Boolean).join(' · '),
    })))
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Production')
    XLSX.writeFile(wb, `[MEKICS] 생산이력_${new Date().toISOString().slice(0, 10)}.xlsx`)
  }
  const statsIn = (pred: (r: { model_name: string | null; yr: number | null }) => boolean) => prodStats.filter(pred).reduce((n, r) => n + r.cnt, 0)
  const familyModels = prodFamily === 'all' ? Object.values(PRODUCT_FAMILIES).flat() : PRODUCT_FAMILIES[prodFamily]
  const prodYears = Array.from(new Set(prodStats.filter(r => !prodModelsFilter || prodModelsFilter.includes(r.model_name || '')).map(r => r.yr).filter(Boolean))).sort((x, y) => Number(y) - Number(x)).map(String)
  const prodPages = Math.max(1, Math.ceil(prodTotal / PROD_PAGE))

  // --- 🔍 매출이력 다중 필터링 ---
  const filteredSalesRecords = salesRecords.filter((item: any) => {
    if (salesSearch.trim()) {
      const q = salesSearch.toLowerCase()
      const matches = (
        (item.serial_number || '').toLowerCase().includes(q) ||
        (item.customer_name || item.hospital_name || '').toLowerCase().includes(q) ||
        (item.item_name || item.product_model || '').toLowerCase().includes(q) ||
        (item.manager || '').toLowerCase().includes(q)
      )
      if (!matches) return false
    }

    if (salesStartDate && item.sales_date && item.sales_date < salesStartDate) return false
    if (salesEndDate && item.sales_date && item.sales_date > salesEndDate) return false

    if (salesMarketFilter !== 'all' && item.market_type !== salesMarketFilter) return false
    if (salesManagerFilter !== 'all' && (item.manager || '미지정') !== salesManagerFilter) return false

    return true
  })

  const managerList = Array.from(new Set(salesRecords.map(s => s.manager || '미지정'))).filter(Boolean)
  const filteredSalesTotalAmount = filteredSalesRecords.reduce((acc, curr) => acc + (Number(curr.amount) || 0), 0)

  // --- 📥 다운로드 센터 필터링 (폴더별 완전 분리) ---
  const filteredDownloadFiles = downloadFiles.filter((file) => {
    // 1. 하위 폴더 카테고리 일치 여부 (sw vs manual)
    if (file.category !== downloadSubTab) return false

    // 2. 제품 선택 필터
    if (selectedDownloadProduct !== 'all' && file.product !== selectedDownloadProduct) return false

    // 3. 키워드 검색
    if (downloadSearch.trim()) {
      const q = downloadSearch.toLowerCase()
      return (
        file.file_name.toLowerCase().includes(q) ||
        file.type.toLowerCase().includes(q) ||
        file.version.toLowerCase().includes(q) ||
        file.description.toLowerCase().includes(q)
      )
    }
    return true
  })

  const applyDatePreset = (preset: 'month' | 'q1' | 'q2' | 'q3' | 'q4' | 'year' | 'all') => {
    const y = currentYear
    if (preset === 'month') {
      const now = new Date()
      const m = String(now.getMonth() + 1).padStart(2, '0')
      const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
      setSalesStartDate(`${y}-${m}-01`)
      setSalesEndDate(`${y}-${m}-${lastDay}`)
    } else if (preset === 'q1') {
      setSalesStartDate(`${y}-01-01`)
      setSalesEndDate(`${y}-03-31`)
    } else if (preset === 'q2') {
      setSalesStartDate(`${y}-04-01`)
      setSalesEndDate(`${y}-06-30`)
    } else if (preset === 'q3') {
      setSalesStartDate(`${y}-07-01`)
      setSalesEndDate(`${y}-09-30`)
    } else if (preset === 'q4') {
      setSalesStartDate(`${y}-10-01`)
      setSalesEndDate(`${y}-12-31`)
    } else if (preset === 'year') {
      setSalesStartDate(`${y}-01-01`)
      setSalesEndDate(`${y}-12-31`)
    } else if (preset === 'all') {
      setSalesStartDate('')
      setSalesEndDate('')
    }
  }

const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    loggingOut.current = false
    setAuthLoading(true)
    setLoginError('')

    const { data, error } = await supabase.auth.signInWithPassword({
      email: loginEmail,
      password: loginPassword,
    })

    if (error) {
      setLoginError('로그인 실패: 이메일 또는 비밀번호를 확인해 주세요.')
    } else {
      // 기억하기 체크 시 브라우저(localStorage)에 저장
      if (rememberMe) {
        localStorage.setItem('mek_saved_email', loginEmail)
      } else {
        localStorage.removeItem('mek_saved_email')
      }
      setSession(data.session)
      loadAllData()
    }
    setAuthLoading(false)
  }

  const handleLogout = async () => {
    loggingOut.current = true
    await supabase.auth.signOut()
    setSession(null)
    // 이전 계정 데이터 비우기 (대리점 → 본사 계정 전환 시 섞이지 않게)
    setAllServiceCases([]); setEquipments([]); setSalesRecords([]); setLinkedDocs([]); setDownloadFiles([])
    setMyRole(null); setMyLevel('none'); setMyName('')
  }
  // 로그아웃 중이거나 로그인 세션이 없을 때는 조회 오류 알림을 띄우지 않음 (로그아웃 직후 권한 오류 팝업 방지)
  const loggingOut = useRef(false)
  const alertLoadError = async (msg: string) => {
    const { data: { session: s } } = await supabase.auth.getSession()
    if (loggingOut.current || !s) return
    alert(`${t("데이터 조회 실패")}: ${msg}`)
  }

  // 🔄 서비스 관련 데이터만 다시 불러오기 (결재·수정·연계·댓글 후 — 매출/생산 데이터는 다시 받지 않아 빠름)
  const loadServiceData = async () => {
    // 서로 관계없는 조회는 동시에 보내기
    const [caseRes, docRes, linkRes, relRes, cRes] = await Promise.all([
      fetchAll((f, t) => supabase.from('service_cases').select('*').order('created_at', { ascending: false }).range(f, t)).then(d => ({ d, e: null as any }), e => ({ d: null as any, e })),
      supabase.from('linked_docs').select('*').order('created_at', { ascending: false }),
      supabase.from('service_case_links').select('doc_id'),
      supabase.from('doc_relations').select('complaint_id, mr_id'),
      supabase.from('comments').select('target_id').eq('deleted', false),
    ])
    if (caseRes.e) await alertLoadError(caseRes.e.message)
    else setAllServiceCases(caseRes.d)
    setLinkedDocs((docRes.data as LinkedDoc[]) || [])
    const counts: Record<string, number> = {}
    for (const r of (linkRes.data || []) as any[]) counts[r.doc_id] = (counts[r.doc_id] || 0) + 1
    setLinkCounts(counts)
    // 고객불만 ↔ MR 연결 수 (본사 전용 — 대리점 계정은 빈 결과)
    const byComplaint: Record<string, number> = {}, byMr: Record<string, number> = {}
    for (const r of (relRes.data || []) as any[]) { byComplaint[r.complaint_id] = (byComplaint[r.complaint_id] || 0) + 1; byMr[r.mr_id] = (byMr[r.mr_id] || 0) + 1 }
    setRelCounts({ byComplaint, byMr })
    const cc: Record<string, number> = {}
    for (const r of (cRes.data || []) as any[]) cc[r.target_id] = (cc[r.target_id] || 0) + 1
    setCommentCounts(cc)
  }

  // 거래처 이름 목록 (거래처 관리에서 수정하면 다시 불러옴)
  const reloadDealers = async () => {
    const dealerData = await fetchAll((f, t) => supabase.from('dealers').select('code, name, region, country').order('code').range(f, t))
    if (dealerData.length === 0) {
      // 대리점 계정은 거래처 목록을 볼 수 없음 → 자기 대리점 정보만
      const { data: mine } = await supabase.rpc('my_dealer_info')
      const d: any = Array.isArray(mine) ? mine[0] : null
      setMyDealerInfo(d || null)
      setDealers(d ? { [d.code]: d.name } : {})
      setDealerRegions(d?.region ? { [d.code]: d.region } : {})
      setDealerCountries(d?.country ? { [d.code]: toAlpha3(d.country) } : {})
      return
    }
    setDealers(Object.fromEntries(dealerData.map((d: any) => [d.code, d.name])))
    setDealerRegions(Object.fromEntries(dealerData.filter((d: any) => d.region).map((d: any) => [d.code, d.region])))
    setDealerCountries(Object.fromEntries(dealerData.map((d: any) => [d.code, toAlpha3(d.country)]).filter((x: any) => x[1])))
  }
  const loadAllData = async () => {
    setLoading(true)
    // 내 역할 / 이름 (결재 권한)
    const { data: { user } } = await supabase.auth.getUser()
    let me0: any = null
    if (user) {
      const { data: me } = await supabase.from('profiles').select('*').eq('user_id', user.id).maybeSingle()
      me0 = me
      setMyRole(me?.role ?? null)
      setMenuHidden(me?.menu_hidden || [])
      setMenuGranted(me?.menu_granted || [])
      setMyLevel((me?.approval_level as any) || 'none')
      setMyPosition(me?.position || '')
      setMyDept(me?.department || '')
      setMyName(me?.full_name || me?.name_en || user.email || '')   // 문서에 기록되는 이름 (한글 우선)
      setMyProfile(me ? { ...me, email: user.email } : { email: user.email })
      // 수정자 이름 표시용 (본사 계정은 전체 프로필 조회 가능)
      const { data: profs } = await supabase.from('profiles').select('*')
      if (profs) setProfileList(profs)
    }
    // 1) 서비스·거래처·자료실 먼저 (가벼움) → 바로 화면 표시
    await Promise.all([
      loadServiceData(),
      reloadDealers().catch((err: any) => alertLoadError(err.message)),
      supabase.from('download_files').select('*').order('id', { ascending: false }).then(({ data }) => { if (data) setDownloadFiles(data) }),
    ])
    setLoading(false)

    // 2) 생산이력·매출 (수만 건) → 뒤에서 이어서 불러오기
    // Supabase 1회 조회 1,000건 제한 → fetchAll 로 끝까지 가져옴
    setBgLoading(true)
    // 대리점 계정은 자기 거래처로 출고된 장비만 조회 (전체를 훑지 않아 빠름)
    const myDealerCode = me0?.role?.startsWith('dealer_') ? me0?.dealer_code : null
    const salesOk = menuState(MENUS.find(m => m.key === 'sales')!, me0?.role ?? null, me0?.menu_hidden, me0?.menu_granted)
      .match(/^(on|fixed)$/) !== null
    // 생산·매출은 차례로 (동시에 보내면 DB 시간 초과가 났던 이력 있음), 매출 분석(소량)은 같이
    const loadEqThenSales = async () => {
      await fetchAll((f, t) => {
        let qb = supabase.from('equipments').select('*')
        if (myDealerCode) qb = qb.eq('dealer_code', myDealerCode)
        return qb.order('manufacture_date', { ascending: false, nullsFirst: false }).order('serial_number').range(f, t)
      }).then(eqData => setEquipments(eqData.map((eq: any) => ({ ...eq, model_name: getModelFromSN(eq.serial_number, eq.model_name) }))),
             (err: any) => alertLoadError(err.message))
      if (!salesOk) return   // 매출은 관리자 + 허용된 계정만
      await fetchAll((f, t) => supabase.from('sales_records').select('*').order('sales_date', { ascending: false }).order('id').range(f, t))
        .then(setSalesRecords, (err: any) => alertLoadError(err.message))
    }
    await Promise.all([loadEqThenSales(), salesOk ? reloadMktLines() : null])
    setBgLoading(false)
  }

  const handleUploadDownloadSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!uploadingDownloadFile) return alert(t("업로드할 파일을 선택해 주세요."))

    setUploading(true)
    const fileExt = uploadingDownloadFile.name.split('.').pop()
    const fileName = `${downloadUploadForm.product}_${downloadUploadForm.type}_${Date.now()}.${fileExt}`
    const filePath = `downloads/${fileName}`

    const { error: storageError } = await supabase.storage.from('download-files').upload(filePath, uploadingDownloadFile)
    if (storageError) {
      alert(`파일 업로드 실패: ${storageError.message}`)
      setUploading(false)
      return
    }

    let publicUrl = '#'
    const { data: urlData } = supabase.storage.from('download-files').getPublicUrl(filePath)
    if (urlData.publicUrl) publicUrl = urlData.publicUrl

    const newEntry = {
      product: downloadUploadForm.product,
      category: downloadUploadForm.category,
      type: downloadUploadForm.type,
      version: downloadUploadForm.version,
      file_name: uploadingDownloadFile.name,
      file_url: publicUrl,
      release_date: new Date().toISOString().slice(0, 10),
      description: downloadUploadForm.description || `${downloadUploadForm.product} ${downloadUploadForm.type} 최신 자료`
    }

    const { data: dbData, error: dbError } = await supabase.from('download_files').insert([newEntry]).select()

    if (dbError || !dbData) {
      alert(`자료 등록 실패: ${dbError?.message || '알 수 없는 오류'}`)
      setUploading(false)
      return
    }
    setDownloadFiles([dbData[0], ...downloadFiles])

    alert(t("다운로드 자료가 성공적으로 등록되었습니다."))
    setShowUploadDownloadModal(false)
    setUploadingDownloadFile(null)
    setUploading(false)
  }

  // 시리얼을 빨리 입력할 때 늦게 온 이전 조회 결과가 화면을 덮지 않도록 순번 확인
  const fetchSeq = useRef(0)
  const handleAutoFetchServiceInfo = async (sn: string) => {
    const seq = ++fetchSeq.current
    setNewServiceSn(sn)
    if (!sn.trim()) return

    const cleanSn = sn.trim().toUpperCase()
    const { data: eq } = await supabase.from('equipments').select('*').eq('serial_number', cleanSn).maybeSingle()
    // 매출은 관리자만 볼 수 있어, 보증 판단에 필요한 날짜만 가져옴
    const { data: saleDate } = isDealer ? { data: null } : await supabase.rpc('first_sale_date', { p_sn: cleanSn })

    const { data: inst } = await supabase.from('installations').select('*').eq('serial_number', cleanSn).order('install_date', { ascending: false, nullsFirst: false }).limit(1).maybeSingle()

    // 병원: 설치확인서 → 이 장비의 최근 서비스 이력 → 병원으로 직접 출고된 장비 (본사 계정은 병원 목록에 연결)
    let hospital = inst?.hospital_name || ''
    let hospitalId: string | null = null
    if (!isDealer) {
      if (hospital) {
        const same = (await loadHospitals().catch(() => [])).filter(h => h.is_active && h.name === hospital)
        hospitalId = same.length === 1 ? same[0].id : null
      } else {
        const { data: last } = await supabase.rpc('last_hospital_of', { p_sn: cleanSn })
        if (last?.[0]) { hospital = last[0].name; hospitalId = last[0].id }
        else if (eq?.dealer_code && isHospitalDealer(eq.dealer_code, dealers[eq.dealer_code] || '')) {
          const h = await ensureDealerHospital(eq.dealer_code, dealers[eq.dealer_code], dealerCountries[eq.dealer_code]).catch(() => null)
          if (h) { hospital = h.name; hospitalId = h.id }
        }
      }
    }
    if (seq !== fetchSeq.current) return
    const model = getModelFromSN(cleanSn, eq?.model_name)

    // 보증: 설치확인서 설치일 → 출고일(없으면 매출일) → 제조일, 기본 2년
    const w = warrantyOf({ ...(eq || {}), serial_number: cleanSn, shipment_date: eq?.shipment_date || saleDate || null }, inst as Installation | null)
    const isWarrantyIn = w ? w.active : true

    setAutoFetchedInfo({
      hospital_name: hospital, product_model: model, isWarrantyIn: isWarrantyIn,
      sales_date: saleDate, shipment_date: eq?.shipment_date, dealer_code: eq?.dealer_code ?? null,
      warranty_end: w?.end, warranty_basis: w?.basis, warranty_unknown: !w
    })

    const dealerRegion = eq?.dealer_code ? dealerRegions[eq.dealer_code] : ''
    setServiceForm(prev => ({
      ...prev,
      // 직접 고른 병원은 유지, 복사 접수는 조회된 병원이 없으면 원본 병원 유지
      ...(prev.hospital_manual || (copiedFrom && !hospital) ? {} : { hospital_name: hospital, hospital_id: hospitalId }),
      classification: isWarrantyIn ? 'warranty in' : 'warranty out',
      dealer_code: eq?.dealer_code || (copiedFrom ? prev.dealer_code : ''),
      country_code: (eq?.dealer_code && dealerCountries[eq.dealer_code]) || prev.country_code,
      region: dealerRegion === 'domestic' || dealerRegion === 'overseas' ? dealerRegion : prev.region
    }))
  }

  const handleSubmitNewService = async (e: React.FormEvent) => {
    e.preventDefault()
    {
      const miss: string[] = []
      if (!newServiceSn.trim()) miss.push(t("장비 시리얼 번호"))
      if (!serviceForm.region) miss.push(t("국내 / 해외 구분"))
      if (!isDealer && !serviceForm.dealer_code) miss.push(t("처리 대리점"))
      if (!isDealer && !serviceForm.country_code) miss.push(t("국가코드"))
      if (!String(serviceForm.hospital_name || '').trim()) miss.push(t("병원명"))
      else if (!isDealer && !serviceForm.hospital_id && serviceForm.hospital_name !== UNKNOWN_HOSPITAL) miss.push(t("병원명 (목록에서 선택)"))
      if (!String(serviceForm.symptom || '').trim()) miss.push(t("주요 고장 증상"))
      if (!String(serviceForm.problem_description || '').trim()) miss.push(t("접수 내용"))
      if (!isDealer && (serviceForm.mek_category === 'vigilance' || serviceForm.mek_category === 'complaint') && !String(serviceForm.medical_opinion || '').trim()) miss.push(t("환자 상태에 대한 의료진 의견"))
      if (miss.length) return alert(`${t("필수 입력 항목을 확인해 주세요")}:\n- ${miss.join('\n- ')}`)
    }
    if (!isDealer && serviceForm.mek_category === 'vigilance' && !confirm(t("의료사고(Vigilance/부작용) 건으로 접수합니다. 경영대리인(품질책임자)에게 알림 메일이 발송됩니다. 계속하시겠습니까?"))) return
    if (serviceForm.withResult && !serviceForm.repair_info.trim()) return alert(t("처리 결과를 함께 등록하려면 수리 결과를 입력해 주세요."))
    // 생산이력에 없는 시리얼이면 장비를 먼저 등록 (서비스 접수 시 자동등록)
    {
      const sn = newServiceSn.trim().toUpperCase()
      const { data: exist } = await supabase.from('equipments').select('serial_number').eq('serial_number', sn).maybeSingle()
      if (!exist && isDealer) return alert(t("등록되지 않았거나 귀사에 출고되지 않은 시리얼 번호입니다. 본사에 문의해 주세요."))
      if (!exist) {
        const { error: eqErr } = await supabase.from('equipments').insert([{
          serial_number: sn, model_name: autoFetchedInfo.product_model || getModelFromSN(sn),
          status: '자동등록(서비스 접수)', source: 'service', dealer_code: serviceForm.dealer_code || null,
        }])
        if (eqErr) return alert(`${t("장비 자동 등록 실패")}: ${eqErr.message}`)
      }
    }
    const caseNo = `CS-${Date.now().toString().slice(-6)}`

    setUploadingFiles(true)
    const up = await uploadCaseMedia(attachedFiles)
    const badLinks = parseLinks(newMediaLinks).filter(u => !isValidLink(u))
    const uploadedUrls = [...up.urls, ...parseLinks(newMediaLinks).filter(isValidLink)]
    setUploadingFiles(false)
    if (up.tooBig.length) alert(tooBigMessage(up.tooBig))
    if (up.skipped.length) alert(`${t("올리지 못한 파일")}:\n${up.skipped.join('\n')}`)
    if (badLinks.length) alert(`${t("올바르지 않은 링크는 제외했습니다")}:\n${badLinks.join('\n')}`)

    const { data: created, error } = await supabase.from('service_cases').insert([{
      case_number: caseNo,
      serial_number: newServiceSn.trim().toUpperCase(),
      hospital_name: serviceForm.hospital_name.trim(),
      ...(isDealer ? {} : { hospital_id: serviceForm.hospital_id }),
      hospital_dept: serviceForm.hospital_dept.trim() || null,
      contact_person: serviceForm.contact_person,
      contact_phone: serviceForm.contact_phone,
      email: serviceForm.email,
      product_model: autoFetchedInfo.product_model,
      dealer_code: isDealer ? (myDealerInfo?.code || null) : (serviceForm.dealer_code || autoFetchedInfo.dealer_code || null),
      symptom: serviceForm.symptom,
      problem_description: serviceForm.problem_description,
      priority: serviceForm.priority,
      classification: serviceForm.classification,
      cause_code: serviceForm.cause_code,
      action_code: serviceForm.action_code,
      status: serviceForm.withResult ? 'Closed' : 'Open',
      issue_description: serviceForm.symptom || serviceForm.problem_description,
      remark: serviceForm.remark,
      region: serviceForm.region || null,
      country_code: serviceForm.country_code || (isDealer ? toAlpha3(myDealerInfo?.country) : '') || null,
      mek_category: isDealer ? null : serviceForm.mek_category,
      mek_doc_no: isDealer ? null : (serviceForm.mek_doc_no.trim() || null),
      customer_request: serviceForm.customer_request.trim() || null,
      medical_opinion: serviceForm.medical_opinion.trim() || null,
      received_date: serviceForm.received_date || new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }),
      quote_date: serviceForm.quote_date || serviceForm.received_date || new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }),
      file_urls: uploadedUrls,
      ...(serviceForm.withResult ? {
        reviewer: myName, cause_analysis: serviceForm.cause_analysis, repair_info: serviceForm.repair_info, resolution_note: serviceForm.repair_info,
        repair_period: repairDays(serviceForm.quote_date || serviceForm.received_date || new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }), serviceForm.processing_date || new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' })),
        processing_date: serviceForm.processing_date || new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }),
        repair_cost: Number(serviceForm.repair_cost) || 0, inspector: serviceForm.inspector || myName,
        qa_status: serviceForm.submitQa && !isDealer ? 'pending' : 'none',
      } : {})
    }]).select().single()

    if (!error && created && newLinkIds.length) {
      const { error: linkErr } = await supabase.from('service_case_links').insert(newLinkIds.map(doc_id => ({ case_id: created.id, doc_id })))
      if (linkErr) alert(`${t("고객불만/MR 연계 실패")}: ${linkErr.message}`)
    }
    if (!error) {
      notifyCase(created?.id)
      // 📋 복사 접수 중이면: 같은 내용으로 다음 시리얼 이어서 접수
      if (copiedFrom !== null && confirm(`${t("신규 서비스 접수 완료!")} (${created?.case_number || ''} / ${newServiceSn.trim().toUpperCase()})\n\n${t("같은 내용으로 다음 시리얼을 이어서 접수하시겠습니까?")}`)) {
        setNewServiceSn('')
        setAutoFetchedInfo({ hospital_name: '', product_model: '', isWarrantyIn: true })
        setAttachedFiles([])
        setNewMediaLinks('')
        setServiceForm(prev => ({ ...prev, processing_date: '', inspector: '' }))
        loadServiceData()
        return
      }
      if (copiedFrom === null) alert(`${t("신규 서비스 접수 완료!")} (${t("첨부파일")} ${uploadedUrls.length})`)
      setShowNewServiceModal(false)
      setNewServiceSn('')
      setAttachedFiles([])
      setNewLinkIds([])
      setNewMediaLinks('')
      setCopiedFrom(null)
      setServiceForm({
        hospital_name: '', hospital_id: null, hospital_dept: '', hospital_manual: false, contact_person: '', contact_phone: '', email: '',
        symptom: '', problem_description: '', priority: 'Medium', classification: 'warranty in',
        cause_code: 'X', action_code: 'PC00', remark: '', region: '', dealer_code: '', country_code: '', mek_category: 'service', mek_doc_no: '', customer_request: '', medical_opinion: '', received_date: '', quote_date: '', withResult: false, cause_analysis: '', repair_info: '', repair_period: '', processing_date: '', repair_cost: '', inspector: '', submitQa: true
      })
      loadServiceData()
    } else {
      alert(`${t("접수 실패")}: ${error.message}`)
    }
  }

  // 📋 복사해서 새 접수: 동일 증상 건을 시리얼만 바꿔 다시 접수 (저장은 건별 1건)
  const handleCopyCase = async (c: any) => {
    if (!c || !confirmLeave()) return
    const { data: linkRows } = await supabase.from('service_case_links').select('doc_id').eq('case_id', c.id)
    const closed = c.status === 'Closed' && !!String(c.repair_info || '').trim()
    setServiceForm({
      hospital_name: c.hospital_name || '', hospital_id: c.hospital_id || null, hospital_dept: c.hospital_dept || '', hospital_manual: false, contact_person: c.contact_person || '', contact_phone: c.contact_phone || '', email: c.email || '',
      symptom: c.symptom || '', problem_description: c.problem_description || '', priority: c.priority || 'Medium', classification: c.classification || 'warranty in',
      cause_code: c.cause_code || 'X', action_code: c.action_code || 'PC00', remark: c.remark || '',
      region: c.region === 'domestic' || c.region === 'overseas' ? c.region : '', dealer_code: c.dealer_code || '',
      country_code: c.country_code || '', mek_category: c.mek_category || 'service', mek_doc_no: c.mek_doc_no || '',
      customer_request: '', medical_opinion: c.medical_opinion || '', received_date: '', quote_date: '',
      // 원본이 처리완료면 처리 결과도 복사 (처리일·검수자·교체부품 LOT는 건마다 새로)
      withResult: closed, cause_analysis: closed ? (c.cause_analysis || '') : '', repair_info: closed ? (c.repair_info || '') : '',
      repair_period: closed ? (c.repair_period || '') : '', processing_date: '', repair_cost: closed && c.repair_cost ? String(c.repair_cost) : '', inspector: '', submitQa: true,
    })
    setNewLinkIds((linkRows || []).map((r: any) => r.doc_id))
    setNewServiceSn('')
    setAutoFetchedInfo({ hospital_name: '', product_model: '', isWarrantyIn: true })
    setAttachedFiles([])
    setNewMediaLinks('')
    setCopiedFrom(c.case_number || '')
    setSelectedReportCase(null); setEditMode(false); setReportWide(false)
    setShowNewServiceModal(true)
  }

  // 💾 레포트 저장 (양식에서 직접 수정) — submit=true 이면 수리 완료 + 품질보증그룹 결재 상신
  const handleSaveReport = async (submit: boolean) => {
    if (!reportModalCase) return
    if (reportModalCase.qa_status === 'approved') return alert(t("품질보증그룹 승인이 끝난 이력은 수정할 수 없습니다. QA에 승인 취소를 요청하세요."))
    if (!String(ef.symptom || '').trim()) return alert(t("증상을 입력해 주세요."))
    if (submit) {
      const miss: string[] = []
      if (!String(ef.hospital_name || '').trim()) miss.push(t("병원명"))
      if (!String(ef.problem_description || '').trim()) miss.push(t("접수 내용"))
      if (!isDealer && (ef.mek_category === 'vigilance' || ef.mek_category === 'complaint') && !String(ef.medical_opinion || '').trim()) miss.push(t("환자 상태에 대한 의료진 의견"))
      if (miss.length) return alert(`${t("결재 상신 전에 필수 입력 항목을 확인해 주세요")}:\n- ${miss.join('\n- ')}`)
    }
    if (!submit && changedEfKeys.length === 0) return alert(t("변경된 내용이 없습니다."))
    // 🔢 시리얼 번호 정정 (본사 계정만)
    const newSn = String(ef.serial_number || '').trim().toUpperCase()
    const snChanged = !isDealer && !!newSn && newSn !== String(reportModalCase.serial_number || '').toUpperCase()
    if (!isDealer && !newSn) return alert(t("시리얼 번호를 입력해 주세요."))
    if (snChanged) {
      const { data: exist } = await supabase.from('equipments').select('serial_number').eq('serial_number', newSn).maybeSingle()
      if (!exist) {
        if (!confirm(`${newSn}\n${t("생산이력에 없는 시리얼입니다. 장비를 자동 등록하고 계속하시겠습니까?")}`)) return
        const { error: eqErr } = await supabase.from('equipments').insert([{
          serial_number: newSn, model_name: getModelFromSN(newSn), status: '자동등록(서비스 접수)', source: 'service', dealer_code: ef.dealer_code || null,
        }])
        if (eqErr) return alert(`${t("장비 자동 등록 실패")}: ${eqErr.message}`)
      }
    }
    if (!isDealer && ef.mek_category === 'vigilance' && catOf(reportModalCase) !== 'vigilance' && !confirm(t("의료사고(Vigilance/부작용) 건으로 변경합니다. 경영대리인(품질책임자)에게 알림 메일이 발송됩니다. 계속하시겠습니까?"))) return
    const changes = changedEfKeys.length ? `\n\n${t("변경된 항목")}:\n${changeList()}` : ''
    if (!confirm((submit ? t("수리 완료로 저장하고 품질보증그룹에 결재를 상신하시겠습니까?") : t("변경된 내용을 저장하시겠습니까?")) + changes)) return
    const patch: any = {
      ...(snChanged ? { serial_number: newSn, product_model: getModelFromSN(newSn) } : {}),
      hospital_name: ef.hospital_name, ...(isDealer ? {} : { hospital_id: ef.hospital_id || null }), hospital_dept: String(ef.hospital_dept || '').trim() || null, contact_person: ef.contact_person, contact_phone: ef.contact_phone, email: ef.email,
      symptom: ef.symptom, issue_description: ef.symptom, problem_description: ef.problem_description, remark: ef.remark,
      reviewer: ef.reviewer, classification: ef.classification, cause_code: ef.cause_code, action_code: ef.action_code,
      cause_analysis: ef.cause_analysis, repair_info: ef.repair_info, resolution_note: ef.repair_info,
      repair_period: repairDays(ef.quote_date || ef.received_date, ef.processing_date) || null, processing_date: ef.processing_date || null, repair_cost: Number(ef.repair_cost) || 0, inspector: ef.inspector,
      received_date: ef.received_date || null,
      quote_date: ef.quote_date || null,
      region: ef.region || null,
      dealer_code: ef.dealer_code || null,
      country_code: ef.country_code || null,
      customer_request: String(ef.customer_request || '').trim() || null,
      medical_opinion: String(ef.medical_opinion || '').trim() || null,
      ...(isDealer ? {} : { mek_category: ef.mek_category || null, mek_doc_no: String(ef.mek_doc_no || '').trim() || null }),
    }
    if (submit) { patch.status = 'Closed'; patch.qa_status = 'pending' }
    const { data: saved, error } = await supabase.from('service_cases').update(patch).eq('id', reportModalCase.id).select().maybeSingle()
    if (error) return alert(`${t("저장 실패")}: ${error.message}`)
    notifyCase(reportModalCase.id)
    alert(submit ? t("저장 완료 — 품질보증그룹 결재가 상신되었습니다.") : t("저장되었습니다."))
    loadServiceData()
    openReport(saved || { ...reportModalCase, ...patch })
  }

  // 📏 용량 초과 안내
  const tooBigMessage = (list: string[]) =>
    `${t("용량이 너무 큽니다.")}\n${t("동영상은 1개당")} ${MAX_VIDEO_MB}MB, ${t("사진은 1개당")} ${MAX_IMAGE_MB}MB${t("까지만 올릴 수 있습니다.")}\n\n${list.join('\n')}\n\n${t("용량이 큰 파일은 구글 드라이브에 올린 뒤 '🔗 링크 추가'로 기재해 주세요.")}`
  const isTooBig = (f: File) => {
    const mb = f.size / 1048576
    return f.type.startsWith('video/') ? mb > MAX_VIDEO_MB : mb > MAX_IMAGE_MB
  }
  const parseLinks = (text: string) => text.split(/[\n\s]+/).map(x => x.trim()).filter(Boolean)

  // 🔗 레포트에 링크 추가 (Google Drive 등)
  const addCaseLinkUrl = async () => {
    if (!reportModalCase) return
    const url = (prompt(t("링크 주소를 붙여넣으세요 (Google Drive 공유 링크 등)")) || '').trim()
    if (!url) return
    if (!isValidLink(url)) return alert(t("올바른 링크 주소가 아닙니다. https:// 로 시작하는 주소를 넣어 주세요."))
    if ((reportModalCase.file_urls || []).includes(url)) return alert(t("이미 추가된 링크입니다."))
    const { error } = await supabase.from('service_cases').update({ file_urls: [...(reportModalCase.file_urls || []), url] }).eq('id', reportModalCase.id)
    if (error) return alert(`${t("저장 실패")}: ${error.message}`)
    refreshOpenCase(reportModalCase.id); loadServiceData()
  }

  // 📷 레포트 사진/동영상 추가 · 삭제 (바로 저장)
  const addCaseMedia = async (files: File[]) => {
    if (!reportModalCase || files.length === 0) return
    setMediaBusy(true)
    const up = await uploadCaseMedia(files)
    if (up.urls.length) {
      const { error } = await supabase.from('service_cases').update({ file_urls: [...(reportModalCase.file_urls || []), ...up.urls] }).eq('id', reportModalCase.id)
      if (error) alert(`${t("저장 실패")}: ${error.message}`)
    }
    setMediaBusy(false)
    if (up.tooBig.length) alert(tooBigMessage(up.tooBig))
    if (up.skipped.length) alert(`${t("올리지 못한 파일")}:\n${up.skipped.join('\n')}`)
    else if (up.tooBig.length) { /* 안내 완료 */ }
    else if (up.savedMB >= 1) alert(`${up.urls.length}${t("개 첨부 완료")} (${t("사진 용량")} ${up.savedMB.toFixed(1)}MB ${t("절약")})`)
    refreshOpenCase(reportModalCase.id); loadServiceData()
  }
  const removeCaseMedia = async (url: string) => {
    if (!reportModalCase || !confirm(t("이 첨부파일을 삭제하시겠습니까?"))) return
    const { error } = await supabase.from('service_cases').update({ file_urls: (reportModalCase.file_urls || []).filter((u: string) => u !== url) }).eq('id', reportModalCase.id)
    if (error) return alert(`${t("삭제 실패")}: ${error.message}`)
    const path = storagePathFromUrl(url)
    if (path) await supabase.storage.from(MEDIA_BUCKET).remove([path])   // 권한이 없으면 목록에서만 빠짐
    refreshOpenCase(reportModalCase.id); loadServiceData()
  }

  // 📎 열린 레포트의 연계 문서
  const loadCaseDocs = async (caseId: any) => {
    setCaseDocIds([])
    if (!caseId) return
    const { data } = await supabase.from('service_case_links').select('doc_id').eq('case_id', caseId)
    setCaseDocIds(((data || []) as any[]).map(r => r.doc_id))
  }
  const refreshOpenCase = async (caseId: any) => {
    const { data } = await supabase.from('service_cases').select('*').eq('id', caseId).maybeSingle()
    if (data) setSelectedReportCase(data)
    loadCaseDocs(caseId)
    loadCaseHistory(caseId)
  }
  const addCaseLink = async (docId: string) => {
    if (!reportModalCase) return
    const { error } = await supabase.from('service_case_links').insert([{ case_id: reportModalCase.id, doc_id: docId }])
    if (error) return alert(`${t("연계 실패")}: ${error.message}`)
    notifyCase(reportModalCase.id)
    refreshOpenCase(reportModalCase.id); loadServiceData()
  }
  const removeCaseLink = async (docId: string) => {
    if (!reportModalCase) return
    if (!confirm(t("이 문서와의 연계를 해제하시겠습니까?"))) return
    const { error } = await supabase.from('service_case_links').delete().eq('case_id', reportModalCase.id).eq('doc_id', docId)
    if (error) return alert(`${t("연계 해제 실패")}: ${error.message}`)
    refreshOpenCase(reportModalCase.id); loadServiceData()
  }
  // 대리점 계정이 본사 전용 화면에 있으면 서비스 현황으로
  useEffect(() => {
    if (isDealer && ['home', 'production', 'sales', 'analysis', 'mr', 'install', 'dealers', 'tradein', 'exploded'].includes(activeTab)) setActiveTab('dealerhome')
    if (!isDealer && myRole && activeTab === 'dealerhome') setActiveTab('home')
    if (myRole && !canSeeSales && ['sales', 'analysis'].includes(activeTab)) setActiveTab(isDealer ? 'dealerhome' : 'home')
    else if (myRole && !canMenu(activeTab)) setActiveTab(isDealer ? 'dealerhome' : 'home')   // 숨긴 메뉴
  }, [isDealer, canSeeSales, activeTab, myRole, menuHidden])

  // 🔎 서비스 목록: QA 결재 필터 + 검색어
  // 국내/해외: 서비스 건에 저장된 값 → 없으면 거래처(출고처) 구분으로
  const regionOf = (sc: any): '' | 'domestic' | 'overseas' => {
    if (sc?.region === 'domestic' || sc?.region === 'overseas') return sc.region
    const code = sc?.dealer_code || eqBySn.get(sc?.serial_number)?.dealer_code
    const r = code ? dealerRegions[code] : ''
    return r === 'domestic' || r === 'overseas' ? r : ''
  }
  const REGION_KO: Record<string, string> = { domestic: '국내', overseas: '해외' }
  // 처리 상태 표시: Open → 접수, Closed → 처리완료 (DB 값은 그대로)
  const statusLabel = (st?: string) => st === 'Closed' ? '처리완료' : '접수'
  // 접수일(YYYY-MM-DD, 한국 시간 기준)
  // 접수일: 레포트에서 수정한 접수일(received_date)이 있으면 그것, 없으면 등록 시각(created_at, 한국시간)
  const caseDate = (sc: any) => sc?.received_date || (sc?.created_at ? new Date(sc.created_at).toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }) : '')
  // ⏱ 수리 기간(일) = 처리일 − 견적일(없으면 접수일). 당일 = 0, 하루 경과 = 1. 내부 관리용 (레포트·인쇄물에는 표시 안 함)
  const repairDays = (from?: string | null, to?: string | null): string => {
    if (!from || !to) return ''
    const d = Math.round((Date.parse(String(to).slice(0, 10)) - Date.parse(String(from).slice(0, 10))) / 86400000)
    return Number.isFinite(d) && d >= 0 ? String(d) : ''
  }
  const visibleCases = allServiceCases.filter(sc => {
    if (qaFilter !== 'all' && (sc.qa_status || 'none') !== qaFilter) return false
    const d = caseDate(sc)
    if (caseDateFrom && d < caseDateFrom) return false
    if (caseDateTo && d > caseDateTo) return false
    if (statusFilter === 'open' && sc.status === 'Closed') return false
    if (statusFilter === 'closed' && sc.status !== 'Closed') return false
    const q = caseSearch.trim().toLowerCase()
    if (!q) return true
    return [sc.case_number, sc.serial_number, sc.hospital_name, sc.symptom, sc.issue_description, sc.complaint_ref, sc.mr_ref, sc.product_model]
      .some(v => String(v || '').toLowerCase().includes(q))
  }).sort((a, b) => {
    const c = caseDate(a).localeCompare(caseDate(b)) || String(a.created_at || '').localeCompare(String(b.created_at || ''))
    return caseSortAsc ? c : -c
  })

  // ⚠️ 저장되지 않은 변경 확인
  const changedEfKeys = Object.keys(ef).filter(k => String(ef[k] ?? '') !== String(efOrig[k] ?? ''))
  const isDirty = editMode && changedEfKeys.length > 0
  const changeList = () => changedEfKeys.map(k => `- ${t(k === 'hospital_id' ? '병원 목록 연결' : FIELD_LABELS[k] || k)}`).join('\n')
  // 나가기 전 확인: 변경 내용이 있으면 물어봄
  const confirmLeave = (msg?: string) => !isDirty || confirm(`${msg || t("저장되지 않은 변경 내용이 있습니다.")}\n\n${changeList()}\n\n${t("저장하지 않고 나가시겠습니까?")}`)
  const closeReport = () => {
    if (!confirmLeave()) return
    setSelectedReportCase(null); setEditMode(false); setReportWide(false)
  }
  // 🗑 삭제: 본인이 등록한 건만 (QA 승인 건 제외), 관리자는 전부
  const canDeleteCase = (c: any) => !!c && (myRole === 'hq_admin' || (!!session?.user?.id && c.created_by === session.user.id && c.qa_status !== 'approved'))
  const handleDeleteCase = async () => {
    const c = reportModalCase
    if (!c || !canDeleteCase(c)) return
    if (!confirm(`${c.case_number} ${t("서비스 이력을 삭제하시겠습니까?")}\n${t("연결된 고객불만/MR 연결, 부품 기록, 댓글도 함께 삭제됩니다. (고객불만/MR 문서 자체는 남습니다)")}`)) return
    const { data, error } = await supabase.from('service_cases').delete().eq('id', c.id).select('id')
    if (error) return alert(`${t("삭제 실패")}: ${error.message}`)
    if (!data || data.length === 0) return alert(t("삭제 권한이 없습니다. 본인이 등록한 건만 삭제할 수 있습니다. (QA 승인 건은 관리자만)"))
    setSelectedReportCase(null); setEditMode(false); setReportWide(false)
    setSelectedCaseIds(ids => ids.filter(x => x !== c.id))
    loadServiceData()
  }
  const cancelEdit = () => {
    if (isDirty && !confirm(`${t("변경한 내용을 취소하시겠습니까?")}\n\n${changeList()}`)) return
    if (reportModalCase) openReport(reportModalCase)
  }
  // 브라우저 창 닫기 / 새로고침 시 경고
  useEffect(() => {
    if (!isDirty) return
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', h)
    return () => window.removeEventListener('beforeunload', h)
  }, [isDirty])

  // 🔢 MR 번호: 품질보증그룹(본사 관리자 포함)만 부여 — 다음 번호 제안 MR-연도-순번
  const canAssignMrNo = myRole === 'hq_qa' || myRole === 'hq_admin'
  const nextMrNo = () => {
    const y = new Date().getFullYear()
    const nums = linkedDocs.filter(d => d.doc_type === 'mr' && !isTempMrNo(d.doc_no)).map(d => d.doc_no.match(new RegExp(`^MR-${y}-(\\d+)$`))?.[1]).filter(Boolean).map(Number)
    return `MR-${y}-${String((nums.length ? Math.max(...nums) : 0) + 1).padStart(3, '0')}`
  }
  const portalUserNames: string[] = Array.from(new Set<string>((Object.values(userNames) as string[]).filter(Boolean))).sort()

  // 📝 새 MR 작성 (번호는 품질보증이 나중에 부여 → 임시 번호로 저장)
  const createMr = async () => {
    const no = `MR-임시-${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}`
    const { data, error } = await supabase.from('linked_docs').insert([{
      doc_type: 'mr', doc_no: no, title: t('새 MR'), status: '작성중', doc_date: new Date().toISOString().slice(0, 10),
      form: { writer_name: myName, writer_dept: myDept, write_date: new Date().toISOString().slice(0, 10), title: '' },
    }]).select().single()
    if (error) return alert(`${t("저장 실패")}: ${error.message}`)
    await loadServiceData()
    setMrDoc(data as LinkedDoc)
  }

  // 📣 → 📝 고객불만 건으로 MR 작성 (내용을 MR 양식에 옮기고 연결, 고객불만 상태 'MR 진행')
  // 문서 열기: 고객불만은 고객불만 화면, MR 은 문서 보기
  const openDoc = (d: LinkedDoc) => d.doc_type === 'complaint' ? setComplaintViewer(d) : setDocViewer(d)
  const createMrFromComplaint = async (c: LinkedDoc) => {
    const f: any = c.form || {}
    const dealerName = dealers[(c as any).dealer_code] || (c as any).dealer_code || ''
    const no = `MR-임시-${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}`
    const content = [`[${t('고객불만')} ${c.doc_no}] ${dealerName}${f.country ? ` (${f.country})` : ''}`, f.serial_number ? `S/N: ${f.serial_number}` : '', '', c.summary || ''].filter((x, i) => x || i === 2).join('\n')
    const { data, error } = await supabase.from('linked_docs').insert([{
      doc_type: 'mr', doc_no: no, title: c.title, status: '작성중', doc_date: new Date().toISOString().slice(0, 10),
      form: { writer_name: myName, writer_dept: myDept, write_date: new Date().toISOString().slice(0, 10), title: c.title, model: f.model || '', req_types: ['Field Complaint'], content },
    }]).select().single()
    if (error) return alert(`${t("저장 실패")}: ${error.message}`)
    const { error: relErr } = await supabase.from('doc_relations').insert([{ complaint_id: c.id, mr_id: data.id }])
    if (relErr) alert(`${t("연결 실패")}: ${relErr.message}`)
    if (['접수', '검토중'].includes(c.status || '접수')) await supabase.from('linked_docs').update({ status: 'MR 진행' }).eq('id', c.id)
    await loadServiceData()
    setComplaintViewer(null)
    setMrDoc(data as LinkedDoc)
  }

  const openCaseById = async (caseId: string) => {
    if (!confirmLeave()) return
    setDocViewer(null)
    const found = allServiceCases.find(c => c.id === caseId)
    if (found) return openReport(found)
    const { data } = await supabase.from('service_cases').select('*').eq('id', caseId).maybeSingle()
    if (data) openReport(data)
  }

  // 레포트 모달 열기 (수리 입력 폼 / 연계 / QA 폼 초기화)
  const openReport = (sc: any) => {
    setSelectedReportCase(sc)
    setReportEditForm({ reviewer: sc.reviewer||myName, reviewer_date: sc.created_at?.slice(0,10)||new Date().toISOString().slice(0,10), classification: sc.classification||'warranty in', cause_code: sc.cause_code||'X', action_code: sc.action_code||'PC00', cause_analysis: sc.cause_analysis||'', repair_info: sc.repair_info||'', repair_period: sc.repair_period||'', repair_cost: sc.repair_cost||0, inspector: sc.inspector||myName, processing_date: sc.processing_date||new Date().toISOString().slice(0,10) })
    setQaForm({ ...linkFromCase(sc), qa_comment: sc.qa_comment || '' })
    setRiskForm({ patient_harm: sc.patient_harm || '', reportable: sc.reportable || '', risk_basis: sc.risk_basis || '' })
    setEditMode(false)
    const efInit = {
      serial_number: sc.serial_number || '',
      hospital_name: sc.hospital_name || '', hospital_id: sc.hospital_id || null, hospital_dept: sc.hospital_dept || '', contact_person: sc.contact_person || '', contact_phone: sc.contact_phone || '', email: sc.email || '',
      symptom: sc.symptom || sc.issue_description || '', problem_description: sc.problem_description || '', remark: sc.remark || '',
      reviewer: sc.reviewer || myName, classification: sc.classification || 'warranty in', cause_code: sc.cause_code || 'X', action_code: sc.action_code || 'PC00',
      cause_analysis: sc.cause_analysis || '', repair_info: sc.repair_info || '', repair_period: sc.repair_period || '',
      processing_date: sc.processing_date || new Date().toISOString().slice(0, 10), repair_cost: sc.repair_cost || 0, inspector: sc.inspector || myName,
      received_date: caseDate(sc),
      quote_date: sc.quote_date || caseDate(sc),
      region: regionOf(sc),
      dealer_code: sc.dealer_code || eqBySn.get(sc.serial_number)?.dealer_code || '',
      country_code: sc.country_code || '',
      customer_request: sc.customer_request || '', medical_opinion: sc.medical_opinion || '',
      mek_category: catOf(sc), mek_doc_no: sc.mek_doc_no || '',
    }
    setEf(efInit)
    setEfOrig(efInit)
    loadCaseDocs(sc.id)
    loadCaseHistory(sc.id)
    loadSigCards([sc.created_by, sc.updated_by, sc.qa_submitted_by, sc.qa_checked_by, sc.qa_reviewed_by, sc.ef_decided_by, sc.risk_by])
  }

  // ✅ 품질보증그룹 결재: 승인 / 반려 / 승인 취소(재검토)
  const handleQaDecision = async (decision: 'reviewed' | 'approved' | 'rejected' | 'pending') => {
    if (!reportModalCase || !isQaApprover) return
    if ((decision === 'reviewed' || decision === 'approved') && reportModalCase.status !== 'Closed' && myRole !== 'hq_admin') return alert(t("처리완료되지 않은 건은 결재할 수 없습니다. 먼저 처리 결과를 입력하고 '수리 완료로 저장'을 해 주세요."))
    if ((decision === 'approved' || decision === 'pending') && !isFinalApprover) return alert(t("최종 승인은 그룹장/팀장(최종 승인 권한)만 할 수 있습니다."))
    if (isDirty) return alert(t("저장되지 않은 변경 내용이 있습니다. 먼저 저장한 뒤 결재해 주세요."))
    if ((decision === 'approved' || decision === 'reviewed') && ['vigilance', 'complaint'].includes(catOf(reportModalCase)) && (!reportModalCase.patient_harm || !reportModalCase.reportable))
      return alert(t("의료사고·고객불만 건은 결재 전에 '품질보증 판단'(환자 위해 여부 / 부작용 보고 대상 / 근거)을 먼저 저장해 주세요."))
    let comment = qaForm.qa_comment.trim()
    if (decision === 'rejected' && !comment) {
      comment = (prompt(t("반려 사유를 입력해 주세요.")) || '').trim()
      if (!comment) return
    }
    const st = reportModalCase.qa_status || 'none'
    // 아직 상신 전(미상신/반려)인 건: 결재권자가 상신과 동시에 결재
    const needSubmit = (decision === 'approved' || decision === 'reviewed') && (st === 'none' || st === 'rejected')
    if (needSubmit) {
      const q = decision === 'approved' ? t("아직 결재 상신 전입니다. 상신과 동시에 최종 승인하시겠습니까?") : t("아직 결재 상신 전입니다. 상신과 동시에 검토 완료 처리하시겠습니까?")
      if (!confirm(q)) return
      setQaSaving(true)
      const { error: subErr } = await supabase.from('service_cases').update({ qa_status: 'pending' }).eq('id', reportModalCase.id)
      if (subErr) { setQaSaving(false); return alert(`${t("결재 처리 실패")}: ${subErr.message}`) }
    } else if (decision !== 'pending' && !canActOn(st) && decision !== 'rejected') {
      return alert(st === 'reviewed' ? t("승인 대기 — 최종 승인만 남았습니다") : t("결재할 단계가 아닙니다."))
    }
    const msg = needSubmit ? '' : decision === 'approved' ? t("최종 승인하시겠습니까? 승인 후에는 수정할 수 없게 잠깁니다.")
      : decision === 'reviewed' ? t("검토 완료 처리하시겠습니까? 상태가 '승인 대기'로 바뀝니다.")
      : decision === 'rejected' ? t("이 서비스 이력을 반려하시겠습니까?") : t("승인을 취소하고 '검토 대기'로 되돌리시겠습니까?")
    if (msg && !confirm(msg)) return
    setQaSaving(true)
    const { data: saved, error } = await supabase.from('service_cases').update({
      qa_status: decision,
      qa_comment: comment || null,
    }).eq('id', reportModalCase.id).select().maybeSingle()
    setQaSaving(false)
    if (error) return alert(`${t("결재 처리 실패")}: ${error.message}`)
    loadServiceData()
    if (saved) openReport(saved)
  }

  // 🩺 품질보증 판단 저장 (환자 위해 여부 / 부작용 보고 대상 / 근거)
  const riskDirty = !!reportModalCase && (riskForm.patient_harm !== (reportModalCase.patient_harm || '') || riskForm.reportable !== (reportModalCase.reportable || '') || riskForm.risk_basis.trim() !== (reportModalCase.risk_basis || ''))
  const handleSaveRisk = async () => {
    if (!reportModalCase || !isQaApprover) return
    if (!riskForm.patient_harm || !riskForm.reportable) return alert(t("환자 위해 여부와 부작용 보고 대상 여부를 모두 선택해 주세요."))
    if (!riskForm.risk_basis.trim()) return alert(t("판단 근거를 입력해 주세요."))
    setQaSaving(true)
    const { data: saved, error } = await supabase.from('service_cases')
      .update({ patient_harm: riskForm.patient_harm, reportable: riskForm.reportable, risk_basis: riskForm.risk_basis.trim() })
      .eq('id', reportModalCase.id).select().maybeSingle()
    setQaSaving(false)
    if (error) return alert(`${t("저장 실패")}: ${error.message}`)
    loadServiceData()
    if (saved) openReport(saved)
  }

  // ✍️ 서명란용 이름/직책/서명 불러오기
  const loadSigCards = async (ids: any[]) => {
    const uniq = Array.from(new Set(ids.filter(Boolean)))
    if (uniq.length === 0) return
    const { data } = await supabase.rpc('signature_cards', { ids: uniq })
    if (data) setSigCards(prev => ({ ...prev, ...Object.fromEntries((data as any[]).map(d => [d.user_id, d])) }))
  }
  const renderSignBox = (uid?: string | null, fallbackName?: string | null) => {
    const card = uid ? sigCards[uid] : undefined
    const name = (card ? pickName(card, lang) : '') || fallbackName
    if (!name) return null
    return (
      <div className="flex flex-col items-center justify-center leading-tight">
        {card?.signature
          ? <img src={card.signature} alt="sign" className="h-10 max-w-[110px] object-contain" />
          : <span className="font-bold text-[12px] py-2">{name}</span>}
        <span className="text-[9px] text-slate-600">{name}{card?.position ? ` ${pickPosition(card.position, lang)}` : ''}</span>
      </div>
    )
  }

  // 📝 수정 이력 (audit_log: 누가 / 언제 / 무엇을)
  const loadCaseHistory = async (caseId: any) => {
    setCaseHistory([])
    if (!caseId) return
    const { data } = await supabase.from('audit_log').select('*')
      .eq('table_name', 'service_cases').eq('row_key', String(caseId)).order('at', { ascending: false }).limit(100)
    setCaseHistory(data || [])
  }
  const changedFields = (h: any) => {
    if (h.action !== 'UPDATE' || !h.old_data || !h.new_data) return []
    return Object.keys(FIELD_LABELS).filter(k => JSON.stringify(h.old_data[k] ?? null) !== JSON.stringify(h.new_data[k] ?? null))
      .map(k => {
        const v = (x: any) => Array.isArray(x) ? `${x.length}${t("개")}` : x
        return { key: k, label: FIELD_LABELS[k], from: v(h.old_data[k]), to: v(h.new_data[k]) }
      })
  }

  // ☑️ QA 일괄 승인 / 반려 (결재 대기 건만)
  const handleBulkQa = async (decision: 'reviewed' | 'approved' | 'rejected') => {
    if (!isQaApprover) return
    if (decision === 'approved' && !isFinalApprover) return
    const unsubmitted = (c: any) => !c.qa_status || c.qa_status === 'none' || c.qa_status === 'rejected'
    const targets = allServiceCases.filter(c => selectedCaseIds.includes(c.id)
      && (decision === 'rejected' ? canActOn(c.qa_status) : canBulkSelect(c.qa_status, c.status))
      && !(decision === 'reviewed' && c.qa_status === 'reviewed'))
    if (targets.length === 0) return alert(decision === 'rejected' ? t("반려할 검토 대기 / 승인 대기 건을 선택해 주세요.") : t("결재할 건을 선택해 주세요."))
    const toSubmit = decision === 'rejected' ? [] : targets.filter(unsubmitted)
    let comment: string | null = null
    if (decision === 'approved' || decision === 'reviewed') {
      const summary = targets.slice(0, 30).map(c => `${c.case_number} · ${t(linkLabel(c))}`).join('\n') + (targets.length > 30 ? `\n… +${targets.length - 30}` : '')
      const q = decision === 'approved' ? t("건을 일괄 승인하시겠습니까? 승인 후에는 잠깁니다.") : t("건을 일괄 검토 완료 처리하시겠습니까?")
      const sub = toSubmit.length ? `\n(${t("상신 전 건")} ${toSubmit.length}${t("건은 상신과 동시에 결재됩니다.")})` : ''
      const skipped = selectedCaseIds.length - targets.length
      const skipNote = skipped > 0 ? `\n(${t("선택한 건 중 결재할 수 없는 건")} ${skipped}${t("건은 제외됩니다.")})` : ''
      if (!confirm(`${targets.length}${q}${sub}${skipNote}\n\n${summary}`)) return
    } else {
      comment = prompt(`${targets.length}${t("건 일괄 반려 — 반려 사유를 입력하세요")}`)
      if (!comment || !comment.trim()) return
    }
    setQaSaving(true)
    if (toSubmit.length) {
      const { error: subErr } = await supabase.from('service_cases').update({ qa_status: 'pending' }).in('id', toSubmit.map(c => c.id))
      if (subErr) { setQaSaving(false); return alert(`${t("결재 처리 실패")}: ${subErr.message}`) }
    }
    const { error } = await supabase.from('service_cases').update({
      qa_status: decision, ...(comment ? { qa_comment: comment.trim() } : {})
    }).in('id', targets.map(c => c.id))
    setQaSaving(false)
    if (error) return alert(`${t("결재 처리 실패")}: ${error.message}`)
    alert(`${targets.length}${decision === 'approved' ? t("건 승인 완료") : decision === 'reviewed' ? t("건 검토 완료") : t("건 반려 완료")}`)
    setSelectedCaseIds([])
    loadServiceData()
  }

  // LOT / HW / SW 버전으로 장비 역추적 (현재 장착 중인 구성품 기준)
  const handleSearch = async (e?: React.FormEvent, targetSn?: string) => {
    if (e) e.preventDefault()
    const query = (targetSn || serialQuery).trim()
    if (!query) return

    setSearchError(false)
    setSearchResult(null)
    if (targetSn) setSerialQuery(targetSn)

    setActiveTab('warranty')

    const { data: eq } = await supabase.from('equipments').select('*').eq('serial_number', query).maybeSingle()
    if (!eq) {
      setSearchError(true)
      return
    }

    eq.model_name = getModelFromSN(eq.serial_number, eq.model_name)

    const [installRes, warrantyRes, serviceRes, salesRes] = await Promise.all([
      supabase.from('installations').select('*').eq('serial_number', query).order('install_date', { ascending: false, nullsFirst: false }).limit(1).maybeSingle(),
      supabase.from('warranties').select('*').eq('serial_number', query).maybeSingle(),
      supabase.from('service_cases').select('*').eq('serial_number', query).order('id', { ascending: false }),
      isDealer ? Promise.resolve({ data: null })
        : !canSeeSales ? supabase.rpc('first_sale_date', { p_sn: query }).then(({ data }) => ({ data: data ? { sales_date: data } : null }))
        : supabase.from('sales_records').select('*').eq('serial_number', query).order('sales_date', { ascending: true }).limit(1).maybeSingle()
    ])
    const { data: compData } = await supabase.from('equipment_components').select('*').eq('serial_number', query).neq('source', 'import_error')
      .order('component').order('created_at', { ascending: false })

    setSearchResult({ equipment: eq, installation: installRes.data, warranty: warrantyRes.data, serviceCases: serviceRes.data || [], sales: salesRes.data, components: compData || [] })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  // 🗑️ 폐기 처리 / 취소 (대리점은 자기 장비만 — DB 함수에서 권한 확인)
  const handleDisposal = async (sn: string, cancel: boolean) => {
    let date: string | null = null, reason = ''
    if (cancel) {
      if (!confirm(`${sn}\n${t("폐기 처리를 취소하시겠습니까?")}`)) return
    } else {
      const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' })
      const d = prompt(`${sn}\n${t("폐기일을 입력하세요 (YYYY-MM-DD)")}`, today)
      if (d === null) return
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d.trim())) return alert(t("날짜 형식이 올바르지 않습니다. 예: 2026-12-02"))
      const r = prompt(t("폐기 사유를 입력하세요 (예: 노후, 수리 불가, 병원 폐기 요청)"), '')
      if (r === null) return
      date = d.trim(); reason = r
    }
    const { error } = await supabase.rpc('set_equipment_disposal', { p_sn: sn, p_date: date, p_reason: reason })
    if (error) return alert(`${t("처리 실패")}: ${error.message}`)
    setEquipments(prev => prev.map(e => e.serial_number === sn ? { ...e, disposed_date: date, disposal_reason: date ? reason : null } : e))
    handleSearch(undefined, sn)
  }

  // 생산이력 DB 저장 (대리점 → 장비 → 구성품 이력 순서)
  const saveProductionData = async (parsed: ProductionParseResult) => {
    if (parsed.equipments.length === 0) { setUploading(false); return alert(t("유효한 생산 데이터가 없습니다.")) }

    // (1) 대리점 등록 (새 코드만 추가, 기존 이름은 유지)
    if (parsed.dealers.length > 0) {
      const { error } = await supabase.from('dealers').upsert(parsed.dealers, { onConflict: 'code', ignoreDuplicates: true })
      if (error) throw new Error(`대리점 저장 실패: ${error.message}`)
    }

    // (2) 기존 장비 상태 확인 (설치 완료 장비는 상태를 되돌리지 않음)
    const sns = parsed.equipments.map(e => e.serial_number)
    const existing = new Map<string, string>()
    for (const part of chunk(sns, 200)) {
      const { data, error } = await supabase.from('equipments').select('serial_number, status').in('serial_number', part)
      if (error) throw new Error(`기존 장비 조회 실패: ${error.message}`)
      data?.forEach((d: any) => existing.set(d.serial_number, d.status))
    }

    const compsBySn = new Map<string, typeof parsed.components>()
    parsed.components.forEach(c => compsBySn.set(c.serial_number, [...(compsBySn.get(c.serial_number) || []), c]))

    const rows = parsed.equipments.map(e => {
      const comps = compsBySn.get(e.serial_number) || []
      const main = comps.find(c => c.component === 'MAIN B/D')
      const pneu = comps.find(c => c.component === 'PNEUMATIC B/D')
      const { dealer_name, ...rest } = e
      return {
        ...rest,
        model_name: getModelFromSN(e.serial_number, e.model_name || undefined),
        status: existing.get(e.serial_number) === 'Installed' ? 'Installed' : e.status,
        board_info: [main?.lot && `MAIN ${main.lot}`, pneu?.lot && `PNEU ${pneu.lot}`].filter(Boolean).join(' | ') || null,
        sw_version: [main?.sw_version && `Main ${main.sw_version}`, pneu?.sw_version && `Pneu ${pneu.sw_version}`].filter(Boolean).join(' / ') || null,
        source: 'omega',
        omega_import_date: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }
    })
    for (const part of chunk(rows, 500)) {
      const { error } = await supabase.from('equipments').upsert(part, { onConflict: 'serial_number' })
      if (error) throw new Error(`장비 저장 실패: ${error.message}`)
    }

    // (3) 구성품 이력: 값이 바뀐 구성품만 새 행 추가, 이전 행은 is_current = false (이력 보존)
    const current = new Map<string, any>()
    for (const part of chunk(sns, 200)) {
      // 장비 200대 × 부품 8~9개 = 1,000행 제한을 넘으므로 끝까지 나눠 읽음 (빠진 부품이 중복 저장되던 오류 방지)
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.from('equipment_components').select('*').eq('is_current', true).in('serial_number', part).order('id').range(from, from + 999)
        if (error) throw new Error(`구성품 조회 실패: ${error.message}`)
        data?.forEach((c: any) => current.set(`${c.serial_number}|${c.component}`, c))
        if (!data || data.length < 1000) break
      }
    }
    const same = (a: any, b: any) => ['lot', 'hw_version', 'sw_version', 'dc_hw_version', 'dc_sw_version'].every(k => (a[k] ?? null) === (b[k] ?? null))
    const toRetire: number[] = []
    const toInsert: any[] = []
    parsed.components.forEach(c => {
      const cur = current.get(`${c.serial_number}|${c.component}`)
      if (cur && same(cur, c)) return
      if (cur) toRetire.push(cur.id)
      toInsert.push({ ...c, source: 'production', is_current: true })
    })
    for (const part of chunk(toRetire, 200)) {
      const { error } = await supabase.from('equipment_components').update({ is_current: false }).in('id', part)
      if (error) throw new Error(`구성품 이력 갱신 실패: ${error.message}`)
    }
    for (const part of chunk(toInsert, 500)) {
      const { error } = await supabase.from('equipment_components').insert(part)
      if (error) throw new Error(`구성품 저장 실패: ${error.message}`)
    }

    const duplicates = sns.filter(sn => existing.has(sn))
    setUploadReport({ show: true, type: '생산이력조회', total: rows.length, inserted: rows.length - duplicates.length, duplicates })
    if (parsed.warnings.length) alert(`확인 필요:\n${parsed.warnings.slice(0, 20).join('\n')}`)
  }
  // 생산이력 여러 파일 / 여러 시트 한 번에 업로드 (OMEGA 모델별 엑셀을 한꺼번에 선택)
  const handleProductionUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || [])
    if (files.length === 0) return
    setUploading(true)
    try {
      const merged: ProductionParseResult = { equipments: [], components: [], dealers: [], warnings: [] }
      const dealerMap = new Map<string, string>()
      const summary: string[] = []
      for (const file of files) {
        const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' })
        for (const sheetName of wb.SheetNames) {
          const matrix: any[][] = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1 })
          let p: ProductionParseResult
          try { p = parseProductionHistory(matrix) } catch (err: any) {
            if (wb.SheetNames.length === 1) merged.warnings.push(`${file.name}: ${err.message}`)
            continue
          }
          // 여러 파일에 같은 SN이 있으면 나중 파일 기준
          const incoming = new Set(p.equipments.map(x => x.serial_number))
          merged.equipments = merged.equipments.filter(x => !incoming.has(x.serial_number)).concat(p.equipments)
          merged.components = merged.components.filter(x => !incoming.has(x.serial_number)).concat(p.components)
          p.dealers.forEach(d => dealerMap.set(d.code, d.name))
          merged.warnings.push(...p.warnings.map(w => `${file.name}: ${w}`))
          const models = Array.from(new Set(p.equipments.map(x => x.model_name || '?'))).join(', ')
          summary.push(`${file.name} → ${p.equipments.length}대 (${models})`)
        }
      }
      merged.dealers = Array.from(dealerMap, ([code, name]) => ({ code, name }))
      if (merged.equipments.length === 0) {
        alert(`유효한 생산 데이터가 없습니다.\n${merged.warnings.join('\n')}`)
        return
      }
      if (summary.length > 1) merged.warnings.unshift(`파일별 결과:\n${summary.join('\n')}`)
      await saveProductionData(merged)
      setProdReload(n => n + 1)
    } catch (err: any) {
      alert(`생산이력 업로드 실패: ${err.message}`)
    } finally {
      setUploading(false)
      if (e.target) e.target.value = ''
    }
  }

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>, type: 'omega' | 'sales') => {
    const file = e.target.files?.[0]
    if (!file) return
    setUploading(true)
    const reader = new FileReader()

    reader.onload = async (evt) => {
      try {
        const matrix: any[][] = XLSX.utils.sheet_to_json(XLSX.read(evt.target?.result, { type: 'array' }).Sheets[XLSX.read(evt.target?.result, { type: 'array' }).SheetNames[0]], { header: 1 })
        if (!matrix || matrix.length <= 1) { setUploading(false); return alert(t("파일 형식 오류.")) }

        if (type === 'omega') {
          await saveProductionData(parseProductionHistory(matrix))

        } else {
          const hr = matrix.findIndex(r => r && (r.includes('LOT번호') || r.includes('매출일')))
          if (hr === -1) { setUploading(false); return alert(t("매출 헤더를 찾을 수 없습니다.")) }
          
          const headers = matrix[hr].map(h => String(h || '').trim())
          const rawRows: any[] = []
          
          const idxLot = headers.indexOf('LOT번호')
          const idxDate = headers.indexOf('매출일')
          const idxCust = headers.indexOf('거래처명')
          const idxAmt = headers.indexOf('매출액(자사)')
          const idxCountry = headers.indexOf('국가')
          const idxItemCode = headers.indexOf('품목')
          const idxItemName = headers.indexOf('품목명')
          const idxBigo = headers.indexOf('비고')
          const idxManager = headers.findIndex(h => h.includes('담당자') || h.includes('영업담당'))

          matrix.slice(hr + 1).forEach(row => {
            const lot = String((idxLot !== -1 ? row[idxLot] : row[7]) || '').trim()
            if (!lot || lot === '*' || lot === 'LOT번호') return
            
            // 날짜는 DB와 같은 YYYY-MM-DD 로 통일 (OMEGA의 2025.06.14 형식이 중복으로 인식되지 않던 문제 방지)
            const dateCell = row[idxDate !== -1 ? idxDate : 1]
            const rawDate = toIsoDate(dateCell) || String(dateCell || '')
            
            const amt = parseFloat(String(row[idxAmt !== -1 ? idxAmt : 15] || '0'))
            const country = String(row[idxCountry !== -1 ? idxCountry : 27] || '대한민국')
            const itemCode = String(row[idxItemCode !== -1 ? idxItemCode : 4] || '')
            const itemName = String(row[idxItemName !== -1 ? idxItemName : 5] || '')
            const manager = idxManager !== -1 ? String(row[idxManager] || '').trim() : '미지정'
            
            const itemType = getItemTypeByOrderCode(itemCode, String(row[idxBigo] || ''))

            rawRows.push({
              serial_number: lot, sales_date: rawDate, amount: isNaN(amt) ? 0 : amt,
              market_type: (country === '대한민국' || country === '한국') ? '국내' : '해외',
              item_type: itemType, customer_name: String(row[idxCust !== -1 ? idxCust : 26] || '미등록'), 
              currency: country, item_name: itemName, manager: manager || '미지정'
            })
          })

          if (rawRows.length === 0) { setUploading(false); return alert(t("유효한 매출 데이터가 없습니다.")) }

          // 중복 판정은 전체 매출 기준 (1,000건 제한 때문에 중복이 이중 합산되던 문제 방지)
          const allSales = await fetchAll((f, t) => supabase.from('sales_records').select('serial_number, sales_date, amount').order('id').range(f, t))
          const existingSalesSet = new Set((allSales || []).map(s => `${s.serial_number}|${s.sales_date}|${s.amount}`))
          
          const duplicates: string[] = []
          const newRows: any[] = []

          rawRows.forEach(r => {
            const key = `${r.serial_number}|${r.sales_date}|${r.amount}`
            if (existingSalesSet.has(key)) duplicates.push(`${r.serial_number} (금액: ${r.amount.toLocaleString()}원)`)
            else newRows.push(r)
          })

          if (newRows.length > 0) {
            // 장비 본체(제품) 매출 중 모델을 알 수 있는 SN만 장비로 자동 등록 (부품 LOT는 장비로 만들지 않음)
            const unitSns = Array.from(new Set(newRows.filter(r => r.item_type === '제품' && getModelFromSN(r.serial_number) !== 'MEK-ICS Ventilator').map(r => r.serial_number)))
            for (const part of chunk(unitSns, 500)) {
              const { error } = await supabase.from('equipments').upsert(part.map(sn => ({ serial_number: sn, model_name: getModelFromSN(sn), status: 'Shipped', board_info: '매출 내역 기반 등록', source: 'sales' })), { onConflict: 'serial_number', ignoreDuplicates: true })
              if (error) throw new Error(`장비 자동등록 실패: ${error.message}`)
            }
          }
          // 장비로 등록된 시리얼의 매출만 저장 (부품·소모품 LOT은 장비가 아니므로 제외 → 외래키 오류 방지)
          const known = new Set<string>()
          for (const part of chunk(Array.from(new Set(newRows.map(r => r.serial_number))), 200)) {
            const { data, error } = await supabase.from('equipments').select('serial_number').in('serial_number', part)
            if (error) throw new Error(`장비 확인 실패: ${error.message}`)
            data?.forEach((d: any) => known.add(d.serial_number))
          }
          const toInsert = newRows.filter(r => known.has(r.serial_number))
          const skipped = newRows.length - toInsert.length
          for (const part of chunk(toInsert, 500)) {
            const { error } = await supabase.from('sales_records').insert(part)
            if (error) throw new Error(`매출 저장 실패: ${error.message}`)
          }
          if (skipped > 0) alert(`장비 시리얼이 아닌 LOT(부품·소모품 등) ${skipped.toLocaleString()}건은 시리얼별 판매 내역에서 제외했습니다.`)

          setUploadReport({ show: true, type: '매출이력조회', total: rawRows.length, inserted: toInsert.length, duplicates })
        }
      } catch (err: any) { alert(`파싱 오류: ${err.message}`) } 
      finally { setUploading(false); if(e.target) e.target.value = ''; }
    }
    reader.readAsArrayBuffer(file)
  }

  // 매출 대시보드 가공
  const targets = { domestic: 63.21, overseasAgency: 28.03, domesticService: 3.75, overseasService: 8.05, ckd: 20.48, india: 23.92, turkey: 15.44, japan: 9.34, usa: 32.26 }
  const actuals = { domestic: 0, overseasAgency: 0, domesticService: 0, overseasService: 0, ckd: 0, india: 0, turkey: 0, japan: 0, usa: 0 }

  salesRecords.filter(s => String(s.sales_date || '').startsWith(currentYear)).forEach(s => {
    const amtIn100M = (Number(s.amount) || 0) / 100000000 
    const country = s.currency || ''; const isService = s.item_type === '서비스'
    if (s.market_type === '국내') {
      if (isService) actuals.domesticService += amtIn100M; else actuals.domestic += amtIn100M
    } else {
      if (isService) actuals.overseasService += amtIn100M
      else {
        if (country.includes('인도')) actuals.india += amtIn100M
        else if (country.includes('터키')) actuals.turkey += amtIn100M
        else if (country.includes('일본')) actuals.japan += amtIn100M
        else if (country.includes('미국')) actuals.usa += amtIn100M
        else if (s.customer_name?.includes('CKD')) actuals.ckd += amtIn100M
        else actuals.overseasAgency += amtIn100M
      }
    }
  })

  const reportData = [
    { label: '국내', target: targets.domestic, actual: actuals.domestic }, { label: '해외 대리점', target: targets.overseasAgency, actual: actuals.overseasAgency },
    { label: '국내서비스', target: targets.domesticService, actual: actuals.domesticService }, { label: '해외서비스', target: targets.overseasService, actual: actuals.overseasService },
    { label: '서비스합계', target: targets.domesticService + targets.overseasService, actual: actuals.domesticService + actuals.overseasService, isGroup: true },
    { label: 'CKD', target: targets.ckd, actual: actuals.ckd }, { label: '지사-인도', target: targets.india, actual: actuals.india },
    { label: '지사-터키', target: targets.turkey, actual: actuals.turkey }, { label: '일본', target: targets.japan, actual: actuals.japan }, { label: '미국', target: targets.usa, actual: actuals.usa }
  ]
  const totalTarget = reportData.filter(d => !d.isGroup).reduce((acc, curr) => acc + curr.target, 0)
  const totalActual = reportData.filter(d => !d.isGroup).reduce((acc, curr) => acc + curr.actual, 0)
  const maxVal = Math.max(...reportData.map(d => Math.max(d.target, d.actual))) * 1.2

  // --- 서비스 파트 통계 및 탭 가공 ---
  // 서비스 매출: 마케팅팀 매출 DB가 있으면 '담당부서 = 서비스, 거래구분 ≠ SKD'(매출 분석의 '서비스'와 같은 기준), 없으면 예전 매출 데이터
  const serviceSales = mktLines.length
    ? mktLines.filter(l => inSeg(l, '서비스') && !isChinaExit(l) && String(l.sales_month || '').startsWith(String(currentYear)))
        .map(l => ({ ...l, amount: Number(l.amount_krw) || 0, market_type: l.region, item_type: '서비스', serial_number: '' }))
    : salesRecords.filter(s => {
        const isService = s.item_type === '서비스'
        const isCurrentYear = s.sales_date ? s.sales_date.startsWith(currentYear) : true
        return isService && isCurrentYear
      })
  const totalServiceSalesAmt = serviceSales.reduce((acc, curr) => acc + (Number(curr.amount) || 0), 0)

  const partsMap: Record<string, number> = {}
  serviceSales.forEach(s => { const name = s.item_name || '기타 부품'; partsMap[name] = (partsMap[name] || 0) + Number(s.amount) })
  const top10Parts = Object.entries(partsMap).sort((a,b) => b[1] - a[1]).slice(0, 10)

  const domesticAgencyMap: Record<string, number> = {}
  const overseasAgencyMap: Record<string, number> = {}

  serviceSales.forEach(s => {
    const name = s.customer_name || '미등록'
    const amt = Number(s.amount) || 0
    if (s.market_type === '국내') {
      domesticAgencyMap[name] = (domesticAgencyMap[name] || 0) + amt
    } else {
      overseasAgencyMap[name] = (overseasAgencyMap[name] || 0) + amt
    }
  })

  const top10DomesticAgencies = Object.entries(domesticAgencyMap).sort((a,b) => b[1] - a[1]).slice(0, 10)
  const top10OverseasAgencies = Object.entries(overseasAgencyMap).sort((a,b) => b[1] - a[1]).slice(0, 10)
  const currentAgencies = agencyTab === 'domestic' ? top10DomesticAgencies : top10OverseasAgencies

  const domesticIssueMap: Record<string, { model: string; desc: string; cases: any[] }> = {}
  const overseasIssueMap: Record<string, { model: string; desc: string; cases: any[] }> = {}

  allServiceCases.filter(sc => caseDate(sc).startsWith(currentYear)).forEach(sc => {
    const eq = eqBySn.get(sc.serial_number)
    const model = eq ? eq.model_name : getModelFromSN(sc.serial_number, sc.product_model)
    const desc = sc.symptom || sc.issue_description || '기타 고장'
    const key = `${model}|${desc.substring(0, 30)}`

    const sales = salesBySn.get(sc.serial_number)
    const rg = regionOf(sc)
    const isDomestic = rg ? rg === 'domestic' : sales ? (sales.market_type === '국내') : !(/[a-zA-Z]/.test(sc.hospital_name || '') && !sc.hospital_name?.includes('병원'))

    const targetMap = isDomestic ? domesticIssueMap : overseasIssueMap
    if (!targetMap[key]) {
      targetMap[key] = { model, desc, cases: [] }
    }
    targetMap[key].cases.push(sc)
  })

  const top5DomesticIssues = Object.values(domesticIssueMap).sort((a,b) => b.cases.length - a.cases.length).slice(0, 5)
  const top5OverseasIssues = Object.values(overseasIssueMap).sort((a,b) => b.cases.length - a.cases.length).slice(0, 5)
  const currentIssues = issueTab === 'domestic' ? top5DomesticIssues : top5OverseasIssues

  // --- 🏠 홈 대시보드 (서비스 중심) 가공 ---
  // 매출 데이터는 정리 전이라 홈에서는 서비스 / 결재 / 장비 현황만 보여줍니다. (매출은 '매출이력조회' 탭)
  const homeNow = new Date()
  const ymOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  const caseYM = (c: any) => caseDate(c).slice(0, 7)
  const thisYM = ymOf(homeNow)
  const prevYM = ymOf(new Date(homeNow.getFullYear(), homeNow.getMonth() - 1, 1))
  const casesThisMonth = allServiceCases.filter(c => caseYM(c) === thisYM).length
  const casesPrevMonth = allServiceCases.filter(c => caseYM(c) === prevYM).length
  const monthDiff = casesThisMonth - casesPrevMonth
  const openCaseCount = allServiceCases.filter(c => c.status !== 'Closed').length
  const qaWaitingCount = allServiceCases.filter(c => c.qa_status === 'pending' || c.qa_status === 'reviewed').length
  const myQaQueue = allServiceCases.filter(c => canActOn(c.qa_status))
  const casesThisYear = allServiceCases.filter(c => caseDate(c).startsWith(currentYear))
  const linkedThisYear = casesThisYear.filter(c => c.link_complaint || c.link_mr)
  const qaBreakdown = (['none', 'pending', 'reviewed', 'approved', 'rejected'] as const).map(k => ({ k, n: casesThisYear.filter(c => (c.qa_status || 'none') === k).length }))
  const qaTotal = Math.max(1, casesThisYear.length)
  const eqThisYear = equipments.filter((e: any) => String(e.manufacture_date || '').startsWith(currentYear)).length
  const eqModelBySn = new Map<string, string>(equipments.map((e: any) => [e.serial_number, e.model_name || e.product_model] as [string, string]))
  const modelOfCase = (c: any) => eqModelBySn.get(c.serial_number) || getModelFromSN(c.serial_number || '', c.product_model)
  const modelCountMap: Record<string, number> = {}
  casesThisYear.forEach(c => { const m = modelOfCase(c); modelCountMap[m] = (modelCountMap[m] || 0) + 1 })
  const modelCounts = Object.entries(modelCountMap).sort((a, b) => b[1] - a[1]).slice(0, 6)
  const modelMax = Math.max(1, ...modelCounts.map(([, n]) => n))
  const monthTrend = Array.from({ length: homeNow.getMonth() + 1 }, (_, i) => {
    const d = new Date(homeNow.getFullYear(), i, 1)
    const key = ymOf(d)
    return { key, label: lang === 'ko' ? `${d.getMonth() + 1}월` : d.toLocaleString('en-US', { month: 'short' }), n: allServiceCases.filter(c => caseYM(c) === key).length }
  })
  const trendMax = Math.max(1, ...monthTrend.map(m => m.n))
  const recentCases = allServiceCases.slice(0, 7)
  const recentLinked = linkedThisYear.slice(0, 4)
  const BAR_COLORS = ['bg-blue-600', 'bg-teal-500', 'bg-indigo-400', 'bg-amber-500', 'bg-slate-400', 'bg-rose-400']
  const QA_BAR: Record<string, string> = { none: 'bg-slate-300', pending: 'bg-amber-400', reviewed: 'bg-sky-400', approved: 'bg-emerald-500', rejected: 'bg-rose-500' }
  const goService = (f: 'all' | 'none' | 'pending' | 'reviewed' | 'rejected' | 'approved' = 'all', st: 'all' | 'open' | 'closed' = 'all') => { setQaFilter(f); setStatusFilter(st); setCaseSearch(''); setActiveTab('service'); setSearchResult(null) }

  const exportServiceExcel = () => {
    // 체크한 건이 있으면 그것만, 없으면 지금 목록(필터 적용)을 받을지 물어봄
    let rows = allServiceCases.filter(c => selectedCaseIds.includes(c.id))
    if (rows.length === 0) {
      if (visibleCases.length === 0) return alert(t("다운로드할 서비스 이력이 없습니다."))
      if (!confirm(`${t("체크한 건이 없습니다.")}\n${t("지금 목록에 보이는")} ${visibleCases.length}${t("건을 모두 다운로드하시겠습니까?")}`)) return
      rows = visibleCases
    }
    const data = rows.map(c => {
      const causeLabel = CAUSE_CLASSIFICATIONS.find(x => x.code === c.cause_code)?.label || c.cause_code || '미분류'
      const actionLabel = ACTION_CLASSIFICATIONS.find(x => x.code === c.action_code)?.label || c.action_code || '미결정'
      return {
        '접수번호': c.case_number, 
        '접수일': caseDate(c),
        '시리얼번호': c.serial_number, 
        '국내/해외': regionOf(c) === 'domestic' ? '국내' : regionOf(c) === 'overseas' ? '해외' : '-',
        '대리점': (() => { const dc = c.dealer_code || eqBySn.get(c.serial_number)?.dealer_code; return dc ? (dealers[dc] || dc) : '-' })(),
        '병원명': c.hospital_name || '-', 
        '부서': c.hospital_dept || '',
        '담당자': c.contact_person || '-',
        '모델명': c.product_model || eqBySn.get(c.serial_number)?.model_name || '-',
        '대표증상원인': causeLabel,
        '대표처리구분': actionLabel,
        '워런티구분': c.classification || 'warranty in', 
        '상태': statusLabel(c.status), 
        '증상': c.symptom || c.issue_description,
        '원인분석': c.cause_analysis || '', 
        '접수내용': c.problem_description || '',
        '요청사항': c.customer_request || '',
        '의료진 의견': c.medical_opinion || '',
        'MEK 검토 구분': catShort(catOf(c), 'ko'),
        '문서번호': c.mek_doc_no || '',
        '환자 위해 여부': harmLabel(c.patient_harm, 'ko'),
        '부작용 보고 대상': reportLabel(c.reportable, 'ko'),
        '판단 근거': c.risk_basis || '',
        '국가코드': c.country_code || '',
        '수리결과': c.repair_info || c.resolution_note || '', 
        '검수자': c.inspector || '', 
        '처리일': c.processing_date || '',
        '연계구분': linkLabel(c),
        '고객불만 접수번호': c.complaint_ref || '',
        '고객불만 내용': c.complaint_summary || '',
        'MR 번호': c.mr_ref || '',
        'MR 내용': c.mr_summary || '',
        'QA 결재': QA_STATUS[c.qa_status || 'none']?.label || '',
        'QA 결재자': c.qa_reviewer || '',
        'QA 결재일': c.qa_reviewed_at?.slice(0, 10) || '',
        'QA 의견': c.qa_comment || '',
        '접수자': c.created_by ? whoName(c.created_by) : '',
        '댓글 수': commentCounts[c.id] || 0,
        '최종 수정자': whoName(c.updated_by || c.created_by),
        '최종 수정일시': fmtDT(c.updated_at || c.created_at)
      } as Record<string, any>
    })
    // 대리점 계정: 본사 내부 항목(고객불만·MR·QA·댓글) 제외 / 영어 화면: 머리글 영어로
    const INTERNAL = ['연계구분', '고객불만 접수번호', '고객불만 내용', 'MR 번호', 'MR 내용', 'QA 결재', 'QA 결재자', 'QA 결재일', 'QA 의견', '댓글 수']
    const out = data.map(r => Object.fromEntries(Object.entries(r)
      .filter(([k]) => !(isDealer && INTERNAL.includes(k)))
      .map(([k, v]) => [lang === 'en' ? t(k) : k, typeof v === 'string' && lang === 'en' && ['국내', '해외', '처리완료', '접수'].includes(v) ? t(v) : v])))
    const ws = XLSX.utils.json_to_sheet(out)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, "Service_Records")
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' })
    XLSX.writeFile(wb, lang === 'en' ? `[MEKICS] Service History_${today}.xlsx` : `[MEKICS] 서비스 이력_${today}.xlsx`)
  }

  if (!isMounted) return null

  // 🔐 로그인 화면
  if (!session) {
    return (
      <div className="min-h-screen bg-[#0B1727] flex items-center justify-center p-6 text-white font-sans">
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-8 max-w-md w-full shadow-2xl space-y-6">
          <div className="text-center space-y-3">
            <div className="bg-white px-5 py-3.5 rounded-2xl inline-block shadow-md">
              <img src="/MEKICS-Service-Portal/logo.png" alt="MEK Logo" className="h-8 w-auto object-contain" />
            </div>
            <p className="text-lg font-black text-slate-100 tracking-wide">Global Service Portal Admin</p>
            <p className="text-xs text-slate-400">{t("포털 접속을 위해 관리자 계정으로 로그인하세요.")}</p>
          </div>

          <form onSubmit={handleLogin} className="space-y-4 text-sm">
            <div>
              <label className="block text-slate-300 font-bold mb-1.5">{t("이메일 주소")}</label>
              <input 
                type="email" 
                required
                placeholder="admin@mek-ics.com" 
                value={loginEmail} 
                onChange={(e) => setLoginEmail(e.target.value)} 
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-4 py-3 text-white placeholder-slate-500 focus:outline-none focus:border-blue-500" 
              />
            </div>
            <div>
              <label className="block text-slate-300 font-bold mb-1.5">{t("비밀번호")}</label>
              <input 
                type="password" 
                required
                placeholder="••••••••" 
                value={loginPassword} 
                onChange={(e) => setLoginPassword(e.target.value)} 
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-4 py-3 text-white placeholder-slate-500 focus:outline-none focus:border-blue-500" 
              />
            </div>

{/* 🔑 로그인 정보 기억하기 체크박스 */}
            <div className="flex items-center justify-between pt-1">
              <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-300 font-medium">
                <input 
                  type="checkbox" 
                  checked={rememberMe} 
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="w-4 h-4 rounded bg-slate-800 border-slate-700 text-blue-600 focus:ring-blue-500 cursor-pointer"
                />
                <span>{t("이메일 기억하기")}</span>
              </label>
            </div>

            {loginError && (
              <p className="text-xs font-bold text-rose-400 bg-rose-950/50 p-3 rounded-lg border border-rose-900">{loginError}</p>
            )}

            <button 
              type="submit" 
              disabled={authLoading}
              className="w-full bg-blue-600 hover:bg-blue-500 text-white font-bold py-3.5 rounded-xl transition shadow-lg mt-2"
            >
              {authLoading ? t("로그인 처리 중...") : t("관리자 로그인")}
            </button>
          </form>

          <div className="text-[11px] text-center text-slate-600 space-y-0.5"><p>© 2026 MEKICS Co., Ltd. Internal Use Only.</p><p className="text-slate-500">Made by {lang === 'en' ? 'Scott Hong (홍선우)' : '홍선우 (Scott Hong)'}</p></div>
        </div>
      </div>
    )
  }

  const pageTitles = { 
    home: '📊 종합 통합 대시보드', production: '🏭 생산이력조회', sales: '💰 매출 분석', analysis: '💰 매출 분석', service: '🛠️ 서비스 현황', complaints: '📣 고객불만', mr: '📝 MR (Modification Request)', dealerhome: '🏠 대시보드', install: '🧾 설치확인서', dealers: '🏢 거래처 관리', warranty: '🔍 워런티 및 라이프사이클 조회', downloads: '📥 자료 및 SW 다운로드 센터', myequip: '📦 내 장비', tradein: '🔁 보상판매', pricelist: '💲 부품 가격표', exploded: '🧩 3D Exploded View'
  }

  return (
    <div id="app-root" className="flex min-h-screen bg-slate-50 text-slate-900 font-sans">
      {bgLoading && (
        <div className="fixed bottom-4 right-4 z-50 bg-slate-800/90 text-white text-xs font-bold px-4 py-2.5 rounded-xl shadow-lg flex items-center gap-2 print:hidden">
          <span className="inline-block w-3 h-3 border-2 border-white/40 border-t-white rounded-full animate-spin" />
          {canSeeSales ? t("생산·매출 데이터 불러오는 중...") : t("생산 데이터 불러오는 중...")}
        </div>
      )}
      
      {/* 1. 좌측 사이드바 (LNB) */}
      {/* 모바일: 메뉴 열렸을 때 뒤 배경 (누르면 닫힘) */}
      {navOpen && <div onClick={() => setNavOpen(false)} className="fixed inset-0 bg-black/40 z-40 md:hidden print:hidden" />}
      <aside className={`w-64 bg-[#0B1727] text-white fixed h-screen top-0 left-0 flex flex-col shadow-2xl z-50 print:hidden overflow-y-auto transition-transform duration-200 md:translate-x-0 ${navOpen ? 'translate-x-0' : '-translate-x-full'}`}>
        <div className="p-6 pb-6">
          {/* MEKICS 로고 클릭 시 대시보드(Home)로 이동 */}
          <div 
            onClick={() => { setActiveTab('home'); setSearchResult(null); }}
            className="bg-white px-4 py-2.5 rounded-xl inline-block shadow-md mb-3 cursor-pointer hover:opacity-90 transition"
            title={t("메인 대시보드로 이동")}
          >
            <img src="/MEKICS-Service-Portal/logo.png" alt="MEKICS Logo" className="h-7 w-auto object-contain" />
          </div>
          {/* 텍스트 크기 확대 및 메인 이동 링크 */}
          <p 
            onClick={() => { setActiveTab('home'); setSearchResult(null); }}
            className="text-base font-black text-white tracking-wide cursor-pointer hover:text-blue-400 transition"
            title={t("메인 대시보드로 이동")}
          >
            Global Service Portal
          </p>
          
          <div className="mt-4 flex items-center justify-between border-t border-slate-800 pt-3">
            <span className="bg-blue-600/30 text-blue-300 text-[10px] font-bold px-2 py-0.5 rounded border border-blue-500/30">
              {myDisplay || myName || session.user.email?.split('@')[0]}
            </span>
            <div className="flex items-center gap-2">
              <Link href="/mypage" className="text-[11px] text-slate-300 hover:text-white underline font-medium">{t("👤 마이페이지")}</Link>
              <button onClick={handleLogout} className="text-[11px] text-slate-400 hover:text-rose-300 underline font-medium">{t("로그아웃")}</button>
            </div>
          </div>
        </div>

        <nav className="flex-1 px-4 space-y-2" onClick={() => setNavOpen(false)}>
          {!isDealer && (<button onClick={() => { setActiveTab('home'); setSearchResult(null); }} className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all font-bold ${activeTab === 'home' ? 'bg-blue-600 text-white shadow-md' : 'text-slate-400 hover:bg-slate-800 hover:text-white'}`}>{t("📊 종합 대시보드")}</button>)}
          {!isDealer && canMenu('production') && (<button onClick={() => { setActiveTab('production'); setSearchResult(null); }} className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all font-bold ${activeTab === 'production' ? 'bg-blue-600 text-white shadow-md' : 'text-slate-400 hover:bg-slate-800 hover:text-white'}`}>{t("🏭 생산이력조회")}</button>)}
          {canSeeSales && (<button onClick={() => { setActiveTab('sales'); setSearchResult(null); }} className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all font-bold ${activeTab === 'sales' ? 'bg-blue-600 text-white shadow-md' : 'text-slate-400 hover:bg-slate-800 hover:text-white'}`}>{t("💰 매출 분석")}</button>)}
          {isDealer && (<button onClick={() => { setActiveTab('dealerhome'); setSearchResult(null); }} className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all font-bold ${activeTab === 'dealerhome' ? 'bg-blue-600 text-white shadow-md' : 'text-slate-400 hover:bg-slate-800 hover:text-white'}`}>{t("🏠 대시보드")}</button>)}
          {isDealer && canMenu('myequip') && (<button onClick={() => { setActiveTab('myequip'); setSearchResult(null); }} className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all font-bold ${activeTab === 'myequip' ? 'bg-blue-600 text-white shadow-md' : 'text-slate-400 hover:bg-slate-800 hover:text-white'}`}>{t("📦 내 장비")}</button>)}
          {canMenu('service') && (<button onClick={() => { setActiveTab('service'); setSearchResult(null); }} className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all font-bold ${activeTab === 'service' ? 'bg-blue-600 text-white shadow-md' : 'text-slate-400 hover:bg-slate-800 hover:text-white'}`}>{t("🛠️ 서비스 현황")}</button>)}
          {canMenu('complaints') && (<button onClick={() => { setActiveTab('complaints'); }} className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all font-bold ${activeTab === 'complaints' ? 'bg-blue-600 text-white shadow-md' : 'text-slate-400 hover:bg-slate-800 hover:text-white'}`}>{t("📣 고객불만")}</button>)}
          {!isDealer && canMenu('mr') && (<button onClick={() => { setActiveTab('mr'); }} className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all font-bold ${activeTab === 'mr' ? 'bg-blue-600 text-white shadow-md' : 'text-slate-400 hover:bg-slate-800 hover:text-white'}`}>{t("📝 MR")}</button>)}
          {!isDealer && canMenu('install') && (<button onClick={() => { setActiveTab('install'); }} className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all font-bold ${activeTab === 'install' ? 'bg-blue-600 text-white shadow-md' : 'text-slate-400 hover:bg-slate-800 hover:text-white'}`}>{t("🧾 설치확인서")}</button>)}
          {!isDealer && canMenu('tradein') && (<button onClick={() => { setActiveTab('tradein'); }} className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all font-bold ${activeTab === 'tradein' ? 'bg-blue-600 text-white shadow-md' : 'text-slate-400 hover:bg-slate-800 hover:text-white'}`}>{t("🔁 보상판매")}</button>)}
          {!isDealer && canMenu('dealers') && (<button onClick={() => { setActiveTab('dealers'); }} className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all font-bold ${activeTab === 'dealers' ? 'bg-blue-600 text-white shadow-md' : 'text-slate-400 hover:bg-slate-800 hover:text-white'}`}>{t("🏢 거래처 관리")}</button>)}
          {canMenu('warranty') && (<button onClick={() => { setActiveTab('warranty'); }} className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all font-bold ${activeTab === 'warranty' ? 'bg-blue-600 text-white shadow-md' : 'text-slate-400 hover:bg-slate-800 hover:text-white'}`}>{t("🔍 워런티 조회")}</button>)}
          {canMenu('pricelist') && (<button onClick={() => { setActiveTab('pricelist'); setSearchResult(null); }} className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all font-bold ${activeTab === 'pricelist' ? 'bg-blue-600 text-white shadow-md' : 'text-slate-400 hover:bg-slate-800 hover:text-white'}`}>{t("💲 부품 가격표")}</button>)}
          {!isDealer && canMenu('exploded') && (<button onClick={() => { setActiveTab('exploded'); setSearchResult(null); }} className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all font-bold ${activeTab === 'exploded' ? 'bg-blue-600 text-white shadow-md' : 'text-slate-400 hover:bg-slate-800 hover:text-white'}`}>{t("🧩 3D Exploded View")}</button>)}
          {canMenu('downloads') && (<button onClick={() => { setActiveTab('downloads'); }} className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all font-bold ${activeTab === 'downloads' ? 'bg-blue-600 text-white shadow-md' : 'text-slate-400 hover:bg-slate-800 hover:text-white'}`}>{t("📥 다운로드 센터")}</button>)}
        </nav>

        <div className="p-6 text-xs text-slate-500 font-medium"><p>© 2026 MEKICS.</p><p>All rights reserved.</p><p className="mt-2 text-slate-400">Made by {lang === 'en' ? 'Scott Hong (홍선우)' : '홍선우 (Scott Hong)'}</p><p className="mt-1 text-slate-600">ver {APP_VERSION}</p></div>
      </aside>

      {/* 2. 메인 콘텐츠 영역 */}
      <div className="flex-1 min-w-0 ml-0 md:ml-64 flex flex-col min-h-screen print:ml-0">
        <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-4 md:px-8 py-3 md:py-5 flex items-center gap-3 print:hidden shadow-sm">
          <button onClick={() => setNavOpen(true)} className="md:hidden -ml-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-700 text-lg leading-none" aria-label="menu">☰</button>
          <h2 className="text-base md:text-xl font-black text-slate-800 truncate">{t(pageTitles[activeTab])}</h2>
        </header>

        <main className="flex-1 min-w-0 p-3 md:p-8 space-y-6 md:space-y-8 print:p-0">
          
          {/* 📊 홈 대시보드 - 서비스 / QA 결재 / 장비 현황 */}
          {activeTab === 'home' && (
            <div className="space-y-6 animate-fade-in">

              {/* 인사말 + SN 바로 조회 + 서비스 접수 */}
              <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
                <div>
                  <h3 className="text-2xl font-black text-slate-800">{lang === 'ko' ? `안녕하세요, ${myDisplay || myName || ''}님` : `Hello, ${myDisplay || myName || ''}`}</h3>
                  <p className="text-sm text-slate-500 mt-1">
                    {homeNow.toLocaleDateString(lang === 'ko' ? 'ko-KR' : 'en-US', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' })}
                    {isQaApprover && myQaQueue.length > 0 && <span className="ml-2 font-bold text-amber-600">· {t("내 결재 대기")} {myQaQueue.length}{t("건")}</span>}
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row gap-3 w-full lg:w-auto">
                  <form onSubmit={(e) => handleSearch(e)} className="flex items-center gap-2 bg-white border border-slate-200 rounded-xl px-4 py-2.5 shadow-sm w-full sm:w-80 focus-within:ring-2 focus-within:ring-blue-500/30">
                    <span className="text-slate-400 text-sm">🔍</span>
                    <input value={serialQuery} onChange={(e) => setSerialQuery(e.target.value)} placeholder={t("시리얼 번호로 바로 조회")} className="flex-1 outline-none text-sm bg-transparent" />
                  </form>
                  <button onClick={() => setShowNewServiceModal(true)} className="bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold px-5 py-2.5 rounded-xl transition shadow whitespace-nowrap">{t("+ 서비스 접수")}</button>
                </div>
              </div>

              {/* KPI 카드 */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <button onClick={() => goService('all')} className="text-left bg-white p-5 rounded-2xl border border-slate-200 shadow-sm hover:border-blue-300 hover:shadow transition">
                  <p className="text-xs font-bold text-slate-500 flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-blue-600"></span>{t("이번 달 서비스 접수")}</p>
                  <p className="text-3xl font-black text-slate-800 mt-2">{casesThisMonth}<span className="text-sm font-bold text-slate-400 ml-1">{t("건")}</span></p>
                  <p className="text-xs text-slate-500 mt-1">{t("전월")} {casesPrevMonth}{t("건")} · <span className={monthDiff > 0 ? 'text-rose-600 font-bold' : monthDiff < 0 ? 'text-emerald-600 font-bold' : ''}>{monthDiff > 0 ? `▲ ${monthDiff}` : monthDiff < 0 ? `▼ ${Math.abs(monthDiff)}` : '–'}</span></p>
                </button>
                <button onClick={() => goService('all', 'open')} className="text-left bg-white p-5 rounded-2xl border border-slate-200 shadow-sm hover:border-blue-300 hover:shadow transition">
                  <p className="text-xs font-bold text-slate-500 flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-rose-500"></span>{t("접수 (처리 전)")}</p>
                  <p className="text-3xl font-black text-slate-800 mt-2">{openCaseCount}<span className="text-sm font-bold text-slate-400 ml-1">{t("건")}</span></p>
                  <p className="text-xs text-slate-500 mt-1">{t("전체")} {allServiceCases.length}{t("건 중")}</p>
                </button>
                <button onClick={() => goService('pending')} className="text-left bg-white p-5 rounded-2xl border border-slate-200 shadow-sm hover:border-amber-300 hover:shadow transition">
                  <p className="text-xs font-bold text-slate-500 flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-amber-500"></span>{t("QA 결재 진행 중")}</p>
                  <p className="text-3xl font-black text-slate-800 mt-2">{qaWaitingCount}<span className="text-sm font-bold text-slate-400 ml-1">{t("건")}</span></p>
                  <p className="text-xs text-slate-500 mt-1">{t("검토 대기 + 승인 대기")}</p>
                </button>
                <button onClick={() => { setActiveTab('production'); setSearchResult(null) }} className="text-left bg-white p-5 rounded-2xl border border-slate-200 shadow-sm hover:border-teal-300 hover:shadow transition">
                  <p className="text-xs font-bold text-slate-500 flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-teal-500"></span>{t("올해 생산 장비")} ({currentYear})</p>
                  <p className="text-3xl font-black text-slate-800 mt-2">{eqThisYear.toLocaleString()}<span className="text-sm font-bold text-slate-400 ml-1">{t("대")}</span></p>
                  <p className="text-xs text-slate-500 mt-1">{t("전체 등록")} {equipments.length.toLocaleString()}{t("대")}</p>
                </button>
              </div>

              {/* 최근 서비스 이력 + 결재 현황 */}
              <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
                <div className="xl:col-span-2 bg-white p-6 rounded-2xl border border-slate-200 shadow-sm min-w-0">
                  <div className="flex justify-between items-center mb-4">
                    <h4 className="font-black text-slate-800">{t("최근 서비스 이력")}</h4>
                    <button onClick={() => goService('all')} className="text-xs font-bold text-blue-600 hover:underline">{t("전체 보기 →")}</button>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm whitespace-nowrap">
                      <thead><tr className="text-xs text-slate-500 border-b border-slate-100">
                        <th className="py-2 pr-3 font-medium">{t("접수번호")}</th><th className="py-2 pr-3 font-medium">{t("시리얼 번호")}</th><th className="py-2 pr-3 font-medium">{t("병원/대리점")}</th><th className="py-2 pr-3 font-medium">{t("증상")}</th><th className="py-2 pr-3 font-medium">{t("연계 구분")}</th><th className="py-2 font-medium">{t("QA 결재")}</th>
                      </tr></thead>
                      <tbody>
                        {recentCases.length === 0 ? (
                          <tr><td colSpan={6} className="py-8 text-center text-slate-400">{t("데이터가 없습니다.")}</td></tr>
                        ) : recentCases.map(sc => (
                          <tr key={sc.id} className="border-b border-slate-50 hover:bg-slate-50 cursor-pointer" onClick={() => openReport(sc)}>
                            <td className="py-2.5 pr-3 font-mono font-bold text-slate-800">{sc.case_number}</td>
                            <td className="py-2.5 pr-3 font-mono text-blue-700">{sc.serial_number}</td>
                            <td className="py-2.5 pr-3 text-slate-700 max-w-[160px] truncate">{sc.hospital_name || '-'}</td>
                            <td className="py-2.5 pr-3 text-slate-700 max-w-[220px] truncate">{sc.symptom || sc.issue_description || '-'}</td>
                            <td className="py-2.5 pr-3"><span className={`px-2 py-0.5 rounded text-[11px] font-bold border ${sc.link_complaint ? 'bg-rose-50 text-rose-700 border-rose-200' : sc.link_mr ? 'bg-violet-50 text-violet-700 border-violet-200' : 'bg-slate-50 text-slate-500 border-slate-200'}`}>{t(linkLabel(sc))}</span></td>
                            <td className="py-2.5"><span className={`px-2 py-0.5 rounded-full text-[11px] font-bold border ${QA_STATUS[sc.qa_status || 'none'].cls}`}>{t(QA_STATUS[sc.qa_status || 'none'].label)}</span></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
                  <div className="flex justify-between items-center mb-4">
                    <h4 className="font-black text-slate-800">{t("QA 결재 현황")} <span className="text-xs font-medium text-slate-400">({currentYear})</span></h4>
                    <button onClick={() => goService('pending')} className="text-xs font-bold text-blue-600 hover:underline">{t("결재하러 가기 →")}</button>
                  </div>
                  <div className="flex h-3 rounded-full overflow-hidden bg-slate-100 mb-4">
                    {qaBreakdown.map(q => q.n > 0 && <div key={q.k} className={QA_BAR[q.k]} style={{ width: `${(q.n / qaTotal) * 100}%` }} title={`${t(QA_STATUS[q.k].label)} ${q.n}`}></div>)}
                  </div>
                  <div className="space-y-2">
                    {qaBreakdown.map(q => (
                      <button key={q.k} onClick={() => goService(q.k)} className="w-full flex items-center justify-between text-sm px-2 py-1.5 rounded-lg hover:bg-slate-50">
                        <span className="flex items-center gap-2 text-slate-700"><span className={`w-2.5 h-2.5 rounded-sm ${QA_BAR[q.k]}`}></span>{t(QA_STATUS[q.k].label)}</span>
                        <span className="font-black text-slate-800">{q.n}</span>
                      </button>
                    ))}
                  </div>
                  <div className="mt-4 pt-4 border-t border-slate-100">
                    <p className="text-xs font-bold text-slate-500 mb-2">{t("고객불만 · MR 연계 건")} <span className="text-slate-400 font-medium">({currentYear} {linkedThisYear.length}{t("건")})</span></p>
                    {recentLinked.length === 0 ? <p className="text-xs text-slate-400">{t("데이터가 없습니다.")}</p> : (
                      <div className="space-y-1.5">
                        {recentLinked.map(sc => (
                          <button key={sc.id} onClick={() => openReport(sc)} className="w-full text-left flex items-center gap-2 text-xs hover:bg-slate-50 rounded-lg px-1.5 py-1">
                            <span className={`shrink-0 px-1.5 py-0.5 rounded font-bold ${sc.link_complaint ? 'bg-rose-50 text-rose-700' : 'bg-violet-50 text-violet-700'}`}>{sc.link_complaint ? t("고객불만") : 'MR'}</span>
                            <span className="font-mono text-slate-700 shrink-0">{sc.serial_number}</span>
                            <span className="text-slate-500 truncate">{sc.complaint_ref || sc.mr_ref || sc.symptom || ''}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* 모델별 / 월별 추이 / 주요 고장 증상 */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
                  <h4 className="font-black text-slate-800 mb-4">{t("모델별 서비스")} <span className="text-xs font-medium text-slate-400">({currentYear})</span></h4>
                  {modelCounts.length === 0 ? <p className="text-sm text-slate-400 py-4 text-center">{t("데이터가 없습니다.")}</p> : (
                    <div className="space-y-3">
                      {modelCounts.map(([m, n], i) => (
                        <div key={m}>
                          <div className="flex justify-between text-xs mb-1"><span className="font-bold text-slate-700">{m}</span><span className="font-black text-slate-800">{n}</span></div>
                          <div className="h-2 bg-slate-100 rounded-full overflow-hidden"><div className={`h-full rounded-full ${BAR_COLORS[i % BAR_COLORS.length]}`} style={{ width: `${(n / modelMax) * 100}%` }}></div></div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
                  <h4 className="font-black text-slate-800 mb-4">{t("월별 접수 추이")} <span className="text-xs font-medium text-slate-400">({currentYear})</span></h4>
                  <div className="h-40 flex items-end gap-3">
                    {monthTrend.map(m => (
                      <div key={m.key} className="flex-1 flex flex-col items-center justify-end h-full">
                        <span className="text-xs font-black text-slate-700 mb-1">{m.n}</span>
                        <div className={`w-full max-w-[36px] rounded-t-md ${m.key === thisYM ? 'bg-blue-600' : 'bg-blue-200'}`} style={{ height: `${Math.max(4, (m.n / trendMax) * 100)}%` }}></div>
                        <span className="text-[11px] text-slate-500 mt-2">{m.label}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
                  <div className="flex justify-between items-center mb-4">
                    <h4 className="font-black text-slate-800">{t("🚨 주요 고장 증상 TOP 5")} <span className="text-xs font-medium text-slate-400">({currentYear})</span></h4>
                    <div className="flex bg-slate-100 p-0.5 rounded-lg text-xs font-bold">
                      <button onClick={() => setIssueTab('domestic')} className={`px-3 py-1 rounded-md transition ${issueTab === 'domestic' ? 'bg-white text-rose-600 shadow-sm' : 'text-slate-500'}`}>{t("국내")}</button>
                      <button onClick={() => setIssueTab('overseas')} className={`px-3 py-1 rounded-md transition ${issueTab === 'overseas' ? 'bg-white text-rose-600 shadow-sm' : 'text-slate-500'}`}>{t("해외")}</button>
                    </div>
                  </div>
                  <div className="space-y-2">
                    {currentIssues.length === 0 ? <p className="text-sm text-slate-400 py-4 text-center">{t("데이터가 없습니다.")}</p> : currentIssues.map((issue, idx) => (
                      <div key={idx} className="flex justify-between items-center text-sm bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                        <div className="pr-2 min-w-0">
                          <span className="block text-xs font-black text-rose-500 mb-0.5">{issue.model}</span>
                          <span className="font-medium text-slate-700 truncate block text-xs">{issue.desc}</span>
                        </div>
                        <button onClick={() => setIssueCasesModal({ title: `${issue.model} - ${issue.desc}`, cases: issue.cases })} className="font-black text-slate-800 bg-white hover:bg-rose-50 hover:text-rose-600 px-2.5 py-1 rounded-lg border text-xs whitespace-nowrap">
                          {issue.cases.length}{t("건 🔍")}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* 💰 서비스 매출 / 부품 TOP 10 / 우수 대리점 (서비스 현황 화면에서 이동) */}
              {canSeeSales && (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 lg:col-span-1">
                  <h3 className="font-bold text-slate-500 mb-1">{t("올해 서비스 파트 총 매출 (")}{currentYear}{t("년)")}</h3>
                  <p className="text-3xl font-black text-blue-700 mb-6 border-b border-slate-100 pb-6">₩{totalServiceSalesAmt.toLocaleString()}</p>
                  <h4 className="font-bold text-slate-800 mb-4 flex items-center gap-2">{t("🥇 많이 판매된 부품 TOP 10")}</h4>
                  <div className="space-y-3">
                    {top10Parts.length === 0 ? <p className="text-sm text-slate-400 py-4 text-center">{t("데이터가 없습니다.")}</p> : top10Parts.map(([part, amt], idx) => (
                      <div key={idx} className="flex justify-between items-center text-sm border-b border-slate-50 pb-2">
                        <span className="font-medium text-slate-700 truncate pr-2"><span className="text-slate-400 font-bold mr-2">{idx+1}</span>{part}</span>
                        <span className="font-mono font-bold text-blue-600">₩{(amt/1000).toLocaleString(undefined, {maximumFractionDigits:0})}k</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 lg:col-span-2">
                  <div>
                    <div className="flex justify-between items-center mb-4">
                      <h4 className="font-bold text-slate-800 flex items-center gap-2">{t("🏆 서비스/부품 구매 우수 대리점 TOP 10")}{' '}<span className="text-xs text-blue-600 font-normal">({currentYear}{t("년)")}</span></h4>
                      <div className="flex bg-slate-100 p-0.5 rounded-lg text-xs font-bold">
                        <button 
                          onClick={() => setAgencyTab('domestic')}
                          className={`px-3 py-1 rounded-md transition ${agencyTab === 'domestic' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
                        >
                          
                          {t("국내")}
                        </button>
                        <button 
                          onClick={() => setAgencyTab('overseas')}
                          className={`px-3 py-1 rounded-md transition ${agencyTab === 'overseas' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
                        >
                          
                          {t("해외")}
                        </button>
                      </div>
                    </div>
                    <div className="space-y-3">
                      {currentAgencies.length === 0 ? <p className="text-sm text-slate-400 py-4 text-center">{t("데이터가 없습니다.")}</p> : currentAgencies.map(([agency, amt], idx) => (
                        <div key={idx} className="flex justify-between items-center text-sm border-b border-slate-50 pb-2">
                          <span 
                            onClick={() => {
                              const records = serviceSales.filter(s => s.customer_name === agency && (s.sales_date || s.sales_month || '').startsWith(currentYear))
                              setAgencyModal({ name: agency, records })
                            }}
                            className="font-medium text-slate-700 truncate pr-2 cursor-pointer hover:text-blue-600 hover:underline flex items-center gap-1"
                            title={t("클릭하여 상세 매출 이력 보기")}
                          >
                            <span className="text-slate-400 font-bold mr-1">{idx+1}</span>
                            {agency}
                          </span>
                          <span className="font-mono font-bold text-emerald-600 whitespace-nowrap">₩{(amt/1000).toLocaleString(undefined, {maximumFractionDigits:0})}k</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
              )}
            </div>
          )}

          {/* 📥 다운로드 센터 탭 (하위 폴더 구분) */}
          {activeTab === 'downloads' && (
            <div className="space-y-6 animate-fade-in">
              {/* 상단 컨트롤 바 */}
              <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
                <div>
                  <h3 className="text-xl font-black text-slate-800 mb-1">{t("📥 MEKICS 자료 및 소프트웨어 다운로드 센터")}</h3>
                  <p className="text-xs text-slate-500">{t("원하시는 폴더(1. Software Download / 2. Manual Download)를 선택하여 최신 펌웨어 및 기술 매뉴얼을 받으세요.")}</p>
                </div>
                <button 
                  onClick={() => setShowUploadDownloadModal(true)} 
                  className="bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold px-5 py-2.5 rounded-xl transition shadow flex items-center gap-2"
                >
                  
                  {t("📤 신규 SW / 자료 등록")}
                </button>
              </div>

              {/* 📂 하위 폴더 메인 구분 탭 (Software Download / Manual Download) */}
              <div className="grid grid-cols-2 gap-4">
                <button
                  onClick={() => setDownloadSubTab('sw')}
                  className={`p-5 rounded-2xl border-2 text-left transition flex items-center gap-4 shadow-sm ${downloadSubTab === 'sw' ? 'bg-amber-50 border-amber-500 text-amber-900 ring-2 ring-amber-500/20' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}`}
                >
                  <div className={`w-12 h-12 rounded-xl flex items-center justify-center text-2xl font-bold ${downloadSubTab === 'sw' ? 'bg-amber-500 text-white' : 'bg-slate-100 text-slate-500'}`}>
                    💻
                  </div>
                  <div>
                    <h4 className="font-black text-base">1. Software Download</h4>
                    <p className="text-xs opacity-75 mt-0.5">{t("Boot, Main, Pneumatic 최신 펌웨어 패키지 (.zip)")}</p>
                  </div>
                </button>

                <button
                  onClick={() => setDownloadSubTab('manual')}
                  className={`p-5 rounded-2xl border-2 text-left transition flex items-center gap-4 shadow-sm ${downloadSubTab === 'manual' ? 'bg-emerald-50 border-emerald-500 text-emerald-900 ring-2 ring-emerald-500/20' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}`}
                >
                  <div className={`w-12 h-12 rounded-xl flex items-center justify-center text-2xl font-bold ${downloadSubTab === 'manual' ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-500'}`}>
                    📚
                  </div>
                  <div>
                    <h4 className="font-black text-base">2. Manual Download</h4>
                    <p className="text-xs opacity-75 mt-0.5">{t("유저 매뉴얼, 서비스 매뉴얼, 퀵 가이드 (.pdf)")}</p>
                  </div>
                </button>
              </div>

              {/* 제품 선택 칩 & 검색바 */}
              <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-400">{t("제품 필터:")}</span>
                    <div className="flex flex-wrap gap-1.5">
                      <button 
                        onClick={() => setSelectedDownloadProduct('all')}
                        className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition border ${selectedDownloadProduct === 'all' ? 'bg-slate-800 text-white border-slate-800 shadow' : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'}`}
                      >
                        
                        {t("전체 보기")}
                      </button>
                      {DOWNLOAD_PRODUCTS.map(p => (
                        <button 
                          key={p}
                          onClick={() => setSelectedDownloadProduct(p)}
                          className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition border ${selectedDownloadProduct === p ? 'bg-blue-600 text-white border-blue-600 shadow' : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'}`}
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                  </div>

                  <input 
                    type="text" 
                    placeholder={t("🔍 파일명, 버전, 설명 검색...")} 
                    value={downloadSearch}
                    onChange={e => setDownloadSearch(e.target.value)}
                    className="w-full md:w-80 px-4 py-2 border border-slate-300 rounded-xl text-sm focus:outline-none focus:border-blue-500 shadow-sm bg-white"
                  />
                </div>
              </div>

              {/* 폴더 내 파일 리스트 Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {filteredDownloadFiles.length === 0 ? (
                  <div className="col-span-full bg-white p-12 rounded-2xl border border-slate-200 text-center text-slate-400 font-medium">
                    {downloadSubTab === 'sw' ? t("등록되거나 검색된 소프트웨어(.zip)가 없습니다.") : t("등록되거나 검색된 매뉴얼(.pdf)이 없습니다.")}
                  </div>
                ) : (
                  filteredDownloadFiles.map((item) => (
                    <div key={item.id} className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm hover:shadow-md transition flex flex-col justify-between space-y-4">
                      <div>
                        <div className="flex justify-between items-start mb-3">
                          <span className="bg-blue-50 text-blue-700 font-mono font-black text-xs px-2.5 py-1 rounded-lg border border-blue-100">
                            {item.product}
                          </span>
                          <span className={`text-xs font-bold px-2.5 py-1 rounded-lg border ${item.category === 'sw' ? 'bg-amber-50 text-amber-800 border-amber-200' : 'bg-emerald-50 text-emerald-800 border-emerald-200'}`}>
                            {t(item.type)}
                          </span>
                        </div>
                        <h4 className="font-extrabold text-slate-800 text-base mb-1 truncate" title={item.file_name}>
                          {item.file_name}
                        </h4>
                        <p className="text-xs text-slate-500 mb-3 leading-relaxed">{item.description}</p>
                        <div className="text-xs text-slate-400 space-y-1 font-mono">
                          <p>{t("버전:")}{' '}<strong className="text-slate-700 font-bold">{item.version}</strong></p>
                          <p>{t("등록일:")}{' '}{item.release_date}</p>
                        </div>
                      </div>

                      <a 
                        href={item.file_url} 
                        download
                        className={`w-full py-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition shadow-sm ${item.category === 'sw' ? 'bg-amber-500 hover:bg-amber-600 text-white' : 'bg-emerald-600 hover:bg-emerald-700 text-white'}`}
                      >
                        {item.category === 'sw' ? t("💾 펌웨어(.zip) 다운로드") : t("📄 매뉴얼(.pdf) 다운로드")}
                      </a>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* 워런티 전용 조회 탭 */}
          {/* 📦 내 장비 (대리점 계정) */}
          {activeTab === 'myequip' && (() => {
            const q = myEquipQuery.trim().toUpperCase()
            const list = equipments.filter(e => !q || String(e.serial_number).toUpperCase().includes(q) || String(e.model_name || '').toUpperCase().includes(q))
            return (
              <div className="bg-white p-4 md:p-6 rounded-2xl shadow-sm border border-slate-200 space-y-4">
                <div className="flex flex-wrap items-center gap-3">
                  <div>
                    <h3 className="font-black text-slate-800">{myDealerInfo?.name || ''}</h3>
                    <p className="text-xs text-slate-500">{t("귀사에 출고된 장비입니다. 시리얼을 누르면 설치 · 서비스 · 폐기 이력을 보고 등록할 수 있습니다.")}</p>
                  </div>
                  <input value={myEquipQuery} onChange={e => setMyEquipQuery(e.target.value)} placeholder={t("🔎 시리얼 / 모델 검색")}
                    className="ml-auto border border-slate-200 rounded-lg px-3 py-2 text-sm w-full md:w-72 focus:border-blue-400 outline-none" />
                </div>
                <div className="flex flex-wrap gap-2 text-xs font-bold text-slate-600">
                  <span className="bg-slate-100 rounded-lg px-2.5 py-1">{t("전체")} {equipments.length}</span>
                  <span className="bg-emerald-50 text-emerald-700 rounded-lg px-2.5 py-1">{t("설치 등록")} {equipments.filter(e => e.installed_date).length}</span>
                  <span className="bg-slate-200 text-slate-700 rounded-lg px-2.5 py-1">{t("폐기")} {equipments.filter(e => e.disposed_date).length}</span>
                </div>
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-left text-sm whitespace-nowrap">
                    <thead className="bg-slate-50 text-slate-600 text-xs">
                      <tr><th className="p-3">{t("시리얼 번호")}</th><th className="p-3">{t("모델")}</th><th className="p-3">{t("출고일")}</th><th className="p-3">{t("설치일")}</th><th className="p-3">{t("상태")}</th></tr>
                    </thead>
                    <tbody>
                      {list.length === 0 && <tr><td colSpan={5} className="p-6 text-center text-slate-400">{t("데이터가 없습니다.")}</td></tr>}
                      {list.slice(0, 500).map(e => (
                        <tr key={e.serial_number} className="border-t border-slate-100 hover:bg-blue-50/40">
                          <td className="p-3"><button onClick={() => handleSearch(undefined, e.serial_number)} className="font-mono font-bold text-blue-700 hover:underline">{e.serial_number}</button></td>
                          <td className="p-3">{e.model_name}</td>
                          <td className="p-3 font-mono text-xs">{e.shipment_date || '-'}</td>
                          <td className="p-3 font-mono text-xs">{e.installed_date || <span className="text-slate-400">{t("미등록")}</span>}</td>
                          <td className="p-3">{e.disposed_date ? <span className="text-xs font-bold bg-slate-200 text-slate-700 rounded px-2 py-0.5">{t("폐기")} {e.disposed_date}</span> : <span className="text-xs font-bold bg-emerald-50 text-emerald-700 rounded px-2 py-0.5">{t("사용 중")}</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {list.length > 500 && <p className="text-xs text-slate-400">{t("앞 500건만 표시합니다. 검색으로 좁혀 주세요.")}</p>}
              </div>
            )
          })()}

          {activeTab === 'warranty' && (
            <div className="space-y-6 animate-fade-in">
              <div className="bg-white p-8 rounded-2xl shadow-sm border border-slate-200 print:hidden">
                <h3 className="text-xl font-black text-slate-800 mb-4">{t("장비 시리얼 번호 (SN) 통합 검색")}</h3>
                <form onSubmit={handleSearch} className="flex gap-4">
                  <input 
                    type="text" 
                    placeholder={t("예: HFT700UA1B0870 또는 MV2000ZA1D0073")} 
                    value={serialQuery} 
                    onChange={(e) => setSerialQuery(e.target.value)} 
                    className="flex-1 border-2 border-slate-200 bg-slate-50 rounded-xl px-5 py-4 focus:outline-none focus:border-blue-500 focus:bg-white text-lg font-mono uppercase transition-colors shadow-inner" 
                    autoFocus 
                  />
                  <button type="submit" className="px-8 py-4 bg-slate-800 hover:bg-slate-900 text-white font-bold rounded-xl transition shadow-lg whitespace-nowrap">{t("조회하기")}</button>
                </form>
                {searchError && (
                  <div className="mt-4 bg-rose-50 border border-rose-200 text-rose-600 text-sm font-bold px-5 py-4 rounded-xl shadow-sm">
                    
                    {t("❌ 해당 시리얼 번호의 장비 정보를 찾을 수 없습니다.")}
                  </div>
                )}
              </div>

              {searchResult && (
                <section className="bg-white rounded-2xl shadow-xl border-2 border-blue-500 overflow-hidden relative animate-fade-in">
                  <div className="bg-blue-50 px-6 py-5 border-b border-blue-100 flex justify-between items-center">
                    <div>
                      <span className="text-xs font-bold text-blue-600 tracking-wider uppercase">{t("통합 라이프사이클 이력")}</span>
                      <div className="flex items-center gap-3 mt-1">
                        <h3 className="text-2xl font-black text-slate-800 font-mono">{searchResult.equipment.serial_number}</h3>
                        <span className="bg-blue-600 text-white text-xs px-3 py-1 rounded-full font-bold">{searchResult.equipment.model_name}</span>
                      </div>
                    </div>
                    <button onClick={() => window.print()} className="bg-slate-800 hover:bg-slate-900 text-white text-xs px-4 py-2 rounded-lg font-bold transition print:hidden shadow-sm">{t("📄 PDF 출력")}</button>
                  </div>

                  <div className="p-6 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-6">
                    <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm text-sm space-y-3">
                      <h4 className="font-extrabold text-slate-800 border-b pb-3 flex items-center gap-2">{t("🏭 제조 스펙")}</h4>
                      <p><span className="text-slate-500 w-20 inline-block">{t("품목:")}</span> <span className="font-bold text-slate-800">{searchResult.equipment.item_name || '-'}</span></p>
                      <p><span className="text-slate-500 w-20 inline-block">{t("생산일자:")}</span> <span className="font-bold text-slate-800">{searchResult.equipment.manufacture_date || '-'}</span>{searchResult.equipment.receipt_type && <span className="ml-2 text-xs bg-slate-100 border px-1.5 py-0.5 rounded">{searchResult.equipment.receipt_type}</span>}</p>
                      <p><span className="text-slate-500 w-20 inline-block">{t("출고처:")}</span> <span className="font-bold text-blue-700">{searchResult.equipment.dealer_code ? `${dealers[searchResult.equipment.dealer_code] || ''} (${searchResult.equipment.dealer_code})` : '-'}</span></p>
                      <p><span className="text-slate-500 w-20 inline-block">{t("출고일:")}</span> <span className="font-bold text-slate-800">{searchResult.equipment.shipment_date || '-'}</span></p>
                      <p><span className="text-slate-500 w-20 inline-block">{t("펌웨어:")}</span> <span className="font-bold text-slate-800">{searchResult.equipment.sw_version || '-'}</span></p>
                      <p className="break-all"><span className="text-slate-500 w-20 inline-block">UDI:</span> <span className="font-mono text-xs text-slate-700">{searchResult.equipment.udi || '-'}</span></p>
                    </div>
                    {canSeeSales && <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm text-sm space-y-3">
                      <h4 className="font-extrabold text-slate-800 border-b pb-3 flex items-center gap-2">{t("💰 판매 이력")}</h4>
                      <p><span className="text-slate-500 w-20 inline-block">{t("고객사:")}</span> <span className="font-bold text-blue-700">{searchResult.sales?.customer_name || t("미등록")}</span></p>
                      <p><span className="text-slate-500 w-20 inline-block">{t("판매금액:")}</span> <span className="font-black text-emerald-600">₩{Number(searchResult.sales?.amount || 0).toLocaleString()}</span></p>
                      <p><span className="text-slate-500 w-20 inline-block">{t("매출구분:")}</span> <span className="font-bold text-slate-800">{searchResult.sales?.item_type || t("제품")} ({searchResult.sales?.market_type || t("국내")})</span></p>
                    </div>}
                    {(() => {
                      const inst = searchResult.installation as Installation | null
                      const w = warrantyOf({ ...searchResult.equipment, shipment_date: searchResult.equipment.shipment_date || searchResult.sales?.sales_date }, inst)
                      return (
                        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm text-sm space-y-3 flex flex-col">
                          <h4 className="font-extrabold text-slate-800 border-b pb-3 flex items-center gap-2">{t("🛡️ 보증 / 설치")}</h4>
                          <div className="flex items-center gap-2 flex-wrap"><WarrantyBadge w={w} />{w && <span className="text-[11px] text-slate-500">{t(BASIS_LABEL[w.basis])}</span>}</div>
                          {w && <p><span className="text-slate-500 w-20 inline-block">{t("보증 기간:")}</span> <span className="font-bold text-slate-800 font-mono text-xs">{w.start} ~ {w.end}</span></p>}
                          <p><span className="text-slate-500 w-20 inline-block">{t("설치일:")}</span> <span className="font-bold text-slate-800">{inst?.install_date || t("미등록")}</span></p>
                          <p><span className="text-slate-500 w-20 inline-block">{t("설치 병원:")}</span> <span className="font-bold text-slate-800">{inst?.hospital_name || '-'}</span></p>
                          <button onClick={() => setInstallEditor(inst ? { initial: inst } : { sn: searchResult.equipment.serial_number })}
                            className="mt-auto w-full border border-blue-300 text-blue-700 hover:bg-blue-50 text-sm font-bold py-2.5 rounded-xl transition print:hidden">
                            {inst ? t("🧾 설치확인서 보기 / 수정") : t("🧾 설치확인서 등록")}
                          </button>
                        </div>
                      )
                    })()}
                    <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm text-sm flex flex-col justify-between">
                      <div>
                        <h4 className="font-extrabold text-slate-800 border-b pb-3 mb-3 flex items-center gap-2">{t("🛠️ A/S 현황")}</h4>
                        <p><span className="text-slate-500">{t("총 A/S 접수:")}</span> <span className="font-black text-rose-600 text-lg ml-2">{searchResult.serviceCases.length}</span>{t("건")}</p>
                      </div>
                      <button onClick={() => { handleAutoFetchServiceInfo(searchResult.equipment.serial_number); setShowNewServiceModal(true); }} className="mt-4 w-full bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold py-3 rounded-xl transition shadow print:hidden">{t("+ 신규 서비스 접수")}</button>
                    </div>
                  </div>
                  
                  {/* 🗑️ 폐기 */}
                  <div className="px-6 pb-6 print:pb-2">
                    {searchResult.equipment.disposed_date ? (
                      <div className="flex flex-wrap items-center gap-3 bg-slate-100 border border-slate-300 rounded-xl px-4 py-3 text-sm">
                        <span className="font-black text-slate-700">{t("🗑️ 폐기 완료")}</span>
                        <span className="font-mono text-slate-700">{searchResult.equipment.disposed_date}</span>
                        {searchResult.equipment.disposal_reason && <span className="text-slate-600">· {searchResult.equipment.disposal_reason}</span>}
                        <button onClick={() => handleDisposal(searchResult.equipment.serial_number, true)} className="ml-auto text-xs font-bold text-slate-500 hover:text-rose-600 underline print:hidden">{t("폐기 취소")}</button>
                      </div>
                    ) : (
                      <button onClick={() => handleDisposal(searchResult.equipment.serial_number, false)} className="text-xs font-bold text-slate-500 hover:text-rose-600 border border-slate-200 hover:border-rose-300 rounded-lg px-3 py-1.5 print:hidden">{t("🗑️ 폐기 처리")}</button>
                    )}
                  </div>

                  {searchResult.components?.length > 0 && (
                    <div className="px-6 pb-6 border-t border-slate-100 pt-4">
                      <h4 className="text-sm font-bold text-slate-700 mb-3">{t("🔧 구성품 (보드 / 모듈) 현황")}{' '}<span className="text-xs font-medium text-slate-400 ml-2">{t("회색 줄 = 교체되기 전 이력")}</span></h4>
                      <div className="overflow-x-auto border border-slate-200 rounded-xl">
                        <table className="w-full text-left text-xs whitespace-nowrap">
                          <thead className="bg-slate-100 text-slate-700">
                            <tr><th className="p-2.5">{t("구성품")}</th><th className="p-2.5">LOT</th><th className="p-2.5">HW</th><th className="p-2.5">SW</th><th className="p-2.5">DC HW / SW</th><th className="p-2.5">{t("등록 경로")}</th><th className="p-2.5">{t("등록일")}</th></tr>
                          </thead>
                          <tbody>
                            {searchResult.components.map((c: any) => (
                              <tr key={c.id} className={`border-b border-slate-100 ${c.is_current ? 'text-slate-800' : 'text-slate-400 line-through decoration-slate-300'}`}>
                                <td className="p-2.5 font-bold">{c.component}</td>
                                <td className="p-2.5 font-mono">
                                  {c.lot || '-'}
                                </td>
                                <td className="p-2.5 font-mono">{c.hw_version || '-'}</td>
                                <td className="p-2.5 font-mono">{c.sw_version || '-'}</td>
                                <td className="p-2.5 font-mono">{[c.dc_hw_version, c.dc_sw_version].filter(Boolean).join(' / ') || '-'}</td>
                                <td className="p-2.5">{c.source === 'service' ? <span className="text-amber-700 font-bold">{t("서비스 교체")}</span> : t("생산")}</td>
                                <td className="p-2.5 font-mono">{c.created_at?.slice(0, 10)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {searchResult.serviceCases.length > 0 && (
                    <div className="px-6 pb-6 border-t border-slate-100 pt-4">
                      <h4 className="text-sm font-bold text-slate-700 mb-3">{t("최근 A/S 내역")}</h4>
                      <div className="space-y-2">
                        {searchResult.serviceCases.map((sc: any) => (
                          <div key={sc.id} className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 flex justify-between items-center text-sm shadow-sm">
                            <div className="flex items-center gap-4">
                              <span className="font-mono font-black text-rose-600">{sc.case_number}</span>
                              <span className="text-slate-700 font-medium">{sc.symptom || sc.issue_description}</span>
                            </div>
                            <button onClick={() => openReport(sc)} className="bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 font-bold px-3 py-1.5 rounded-lg text-xs shadow-sm flex items-center gap-1">
                              
                              {t("📄 레포트 보기/출력")}
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </section>
              )}
            </div>
          )}

          {/* 생산이력조회 */}
          {activeTab === 'production' && (
            <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 animate-fade-in">
              <div className="flex justify-between items-center mb-6">
                <div className="flex items-center gap-3">
                  <h3 className="text-xl font-black text-slate-800">{t("생산/제조 마스터 DB")}</h3>
                  <span className="text-sm bg-blue-50 text-blue-700 px-4 py-1.5 rounded-lg font-bold border border-blue-100">{t("총")}{' '}{equipments.length}{t("대")}</span>
                </div>
                <input type="file" multiple accept=".xlsx, .xls, .csv" ref={prodFileInputRef} onChange={handleProductionUpload} className="hidden" />
                <button onClick={() => prodFileInputRef.current?.click()} disabled={uploading} className="bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold px-5 py-2.5 rounded-lg transition shadow-sm flex items-center gap-2">
                  {uploading ? t("저장 중...") : t("🏭 생산이력 업로드 (여러 파일 가능)")}
                </button>
              </div>

              {/* 🔎 통합 조회: 제품군 → 모델명 → 연도 → 출고상태 → 검색어 (시리얼·거래처·LOT·HW/SW 버전) */}
              <div className="mb-4 bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <select value={prodFamily} onChange={e => { setProdFamily(e.target.value); setProdModel('all'); setProdPage(0) }} className="border border-slate-300 rounded-xl px-3 py-2 text-sm font-bold bg-white">
                    <option value="all">{t("전체 제품군")} ({statsIn(() => true).toLocaleString()})</option>
                    {Object.entries(PRODUCT_FAMILIES).map(([f, ms]) => <option key={f} value={f}>{f} ({statsIn(r => ms.includes(r.model_name || '')).toLocaleString()})</option>)}
                  </select>
                  <select value={prodModel} onChange={e => { setProdModel(e.target.value); setProdPage(0) }} className="border border-slate-300 rounded-xl px-3 py-2 text-sm font-bold bg-white">
                    <option value="all">{t("전체 모델명")}</option>
                    {familyModels.map(m => <option key={m} value={m}>{m} ({statsIn(r => r.model_name === m && (prodYear === 'all' || String(r.yr) === prodYear)).toLocaleString()})</option>)}
                  </select>
                  <select value={prodYear} onChange={e => { setProdYear(e.target.value); setProdPage(0) }} className="border border-slate-300 rounded-xl px-3 py-2 text-sm font-bold bg-white">
                    <option value="all">{t("전체 연도")}</option>
                    {prodYears.map(y => <option key={y} value={y}>{y}{t("년")}</option>)}
                  </select>
                  <select value={prodShip} onChange={e => { setProdShip(e.target.value as 'all' | 'shipped' | 'stock' | 'nodata'); setProdPage(0) }} className="border border-slate-300 rounded-xl px-3 py-2 text-sm font-bold bg-white">
                    <option value="all">{t("전체 출고상태")}</option>
                    <option value="shipped">{t("출고처 있음")}</option>
                    <option value="stock">{t("재고")}</option>
                    <option value="nodata">{t("출고처 정보 없음")}</option>
                  </select>
                  <input type="text" value={prodSearch} onChange={e => setProdSearch(e.target.value)}
                    placeholder={t("🔍 시리얼 번호, 출고처 검색")}
                    className="flex-1 min-w-[260px] px-4 py-2 border border-slate-300 rounded-xl text-sm focus:outline-none focus:border-blue-500 bg-white" />
                  {(prodFamily !== 'all' || prodModel !== 'all' || prodYear !== 'all' || prodShip !== 'all' || prodSearch) && (
                    <button onClick={() => { setProdFamily('all'); setProdModel('all'); setProdYear('all'); setProdShip('all'); setProdSearch(''); setProdPage(0) }} className="text-xs font-bold text-slate-500 hover:text-slate-800 px-2 py-2">{t("초기화")}</button>
                  )}
                  <button onClick={exportProdExcel} disabled={prodLoading || prodTotal === 0} className="bg-slate-800 hover:bg-slate-900 disabled:opacity-40 text-white text-sm font-bold px-4 py-2 rounded-xl">{t("📄 엑셀")}</button>
                </div>
                <div className="text-xs text-slate-500">
                  {prodLoading ? t("조회 중...") : <>{t("검색 결과")} <b className="text-slate-800">{prodTotal.toLocaleString()}</b>{t("대")}</>}
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-xl max-h-[700px] overflow-y-auto">
                <table className="w-full text-left text-sm whitespace-nowrap">
                  <thead className="sticky top-0 bg-slate-100 text-slate-700 shadow-sm z-10">
                    <tr><th className="p-4">{t("시리얼 번호")}</th><th className="p-4">{t("모델명")}</th><th className="p-4">{t("생산일자")}</th><th className="p-4">{t("출고처")}</th><th className="p-4">{t("출고일")}</th><th className="p-4">{t("HW/SW 사양")}</th><th className="p-4">{t("상태")}</th></tr>
                  </thead>
                  <tbody>
                    {prodRows.map((eq) => (
                      <tr key={eq.serial_number} onClick={() => handleSearch(undefined, eq.serial_number)} className="border-b border-slate-100 hover:bg-blue-50 cursor-pointer transition">
                        <td className="p-4 font-mono font-bold text-blue-700">{eq.serial_number}</td><td className="p-4 font-bold text-emerald-700">{eq.model_name}</td><td className="p-4 text-slate-600 font-medium">{eq.manufacture_date || '-'}</td><td className="p-4 text-slate-700 font-medium truncate max-w-[220px]">{eq.dealer_code ? (dealers[eq.dealer_code] || eq.dealer_code) : '-'}</td><td className="p-4 text-slate-600 font-mono">{eq.shipment_date || '-'}</td><td className="p-4 text-slate-500 truncate max-w-[300px]">{eq.board_info}{eq.sw_version ? ` · ${eq.sw_version}` : ''}</td><td className="p-4"><span className="bg-white border border-slate-200 text-slate-700 px-3 py-1.5 rounded-lg text-xs font-bold shadow-sm">{eq.status}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-4 flex items-center justify-between text-sm">
                <span className="text-slate-500">{prodTotal > 0 ? `${(prodPage * PROD_PAGE + 1).toLocaleString()}–${Math.min((prodPage + 1) * PROD_PAGE, prodTotal).toLocaleString()} / ${prodTotal.toLocaleString()}` : ''}</span>
                <div className="flex items-center gap-1">
                  <button onClick={() => setProdPage(0)} disabled={prodPage === 0 || prodLoading} className="px-3 py-1.5 rounded-lg border border-slate-200 font-bold disabled:opacity-40 hover:bg-slate-50">«</button>
                  <button onClick={() => setProdPage(p => Math.max(0, p - 1))} disabled={prodPage === 0 || prodLoading} className="px-3 py-1.5 rounded-lg border border-slate-200 font-bold disabled:opacity-40 hover:bg-slate-50">‹</button>
                  <span className="px-3 font-bold text-slate-700">{prodPage + 1} / {prodPages}</span>
                  <button onClick={() => setProdPage(p => Math.min(prodPages - 1, p + 1))} disabled={prodPage >= prodPages - 1 || prodLoading} className="px-3 py-1.5 rounded-lg border border-slate-200 font-bold disabled:opacity-40 hover:bg-slate-50">›</button>
                  <button onClick={() => setProdPage(prodPages - 1)} disabled={prodPage >= prodPages - 1 || prodLoading} className="px-3 py-1.5 rounded-lg border border-slate-200 font-bold disabled:opacity-40 hover:bg-slate-50">»</button>
                </div>
              </div>
            </div>
          )}

          {/* 매출이력조회 */}
          {canSeeSales && activeTab === 'sales' && (
            <div className="flex gap-2 mb-4 animate-fade-in">
              {([['analysis', '💹 매출 분석'], ['records', '🔎 시리얼별 판매 내역']] as const).map(([k, label]) => (
                <button key={k} onClick={() => setSalesView(k)} className={`px-4 py-2 rounded-xl text-sm font-bold border transition ${salesView === k ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}>{t(label)}</button>
              ))}
            </div>
          )}
          {canSeeSales && activeTab === 'sales' && salesView === 'analysis' && (
            <SalesAnalysisTab dealers={dealers} canUpload={myRole === 'hq_admin'} onUploaded={reloadMktLines} />
          )}
          {canSeeSales && activeTab === 'sales' && salesView === 'records' && (
            <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 animate-fade-in space-y-6">
              <p className="text-xs text-slate-500 -mb-2">{t("예전 매출 데이터(판매 시리얼 포함) 조회 화면입니다. 매출 금액 분석은 '매출 분석'에서 보세요.")}</p>
              <div className="flex justify-between items-center">
                <div className="flex items-center gap-3">
                  <h3 className="text-xl font-black text-slate-800">{t("전체 매출 전표 내역")}</h3>
                  <span className="text-sm bg-blue-50 text-blue-700 px-4 py-1.5 rounded-lg font-bold border border-blue-100">{t("조회")}{' '}{filteredSalesRecords.length}{t("건 / 전체")}{' '}{salesRecords.length}{t("건")}</span>
                </div>
                <input type="file" accept=".xlsx, .xls, .csv" ref={salesFileInputRef} onChange={(e) => handleFileUpload(e, 'sales')} className="hidden" />
                {myRole === 'hq_admin' && <button onClick={() => salesFileInputRef.current?.click()} disabled={uploading} className="bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold px-5 py-2.5 rounded-lg transition shadow-sm flex items-center gap-2">
                  {uploading ? t("저장 중...") : t("💰 매출현황 업로드")}
                </button>}
              </div>

              {/* 📅 상세 날짜 및 담당자/시장 다중 필터링 바 */}
              <div className="bg-slate-50 p-5 rounded-2xl border border-slate-200 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-2 text-sm font-bold text-slate-700">
                    <span>{t("📅 매출 기간:")}</span>
                    <input 
                      type="date" 
                      value={salesStartDate} 
                      onChange={e => setSalesStartDate(e.target.value)}
                      className="border border-slate-300 rounded-lg px-3 py-1.5 bg-white text-sm font-mono focus:border-blue-500 outline-none shadow-sm"
                    />
                    <span>~</span>
                    <input 
                      type="date" 
                      value={salesEndDate} 
                      onChange={e => setSalesEndDate(e.target.value)}
                      className="border border-slate-300 rounded-lg px-3 py-1.5 bg-white text-sm font-mono focus:border-blue-500 outline-none shadow-sm"
                    />
                  </div>

                  <div className="flex items-center gap-1.5 text-xs font-bold bg-white p-1 rounded-xl border border-slate-200 shadow-sm">
                    <button onClick={() => applyDatePreset('month')} className="px-3 py-1.5 rounded-lg hover:bg-slate-100 transition">{t("당월")}</button>
                    <button onClick={() => applyDatePreset('q1')} className="px-3 py-1.5 rounded-lg hover:bg-slate-100 transition">{t("1분기")}</button>
                    <button onClick={() => applyDatePreset('q2')} className="px-3 py-1.5 rounded-lg hover:bg-slate-100 transition">{t("2분기")}</button>
                    <button onClick={() => applyDatePreset('q3')} className="px-3 py-1.5 rounded-lg hover:bg-slate-100 transition">{t("3분기")}</button>
                    <button onClick={() => applyDatePreset('q4')} className="px-3 py-1.5 rounded-lg hover:bg-slate-100 transition">{t("4분기")}</button>
                    <button onClick={() => applyDatePreset('year')} className="px-3 py-1.5 rounded-lg bg-blue-50 text-blue-700 font-black">{t("올해(")}{currentYear})</button>
                    <button onClick={() => applyDatePreset('all')} className="px-3 py-1.5 rounded-lg text-slate-500 hover:bg-slate-100 transition">{t("전체기간")}</button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-3">
                  <div className="flex items-center gap-4">
                    <div className="flex items-center gap-2 text-sm font-bold text-slate-700">
                      <span>{t("🌐 구분:")}</span>
                      <select 
                        value={salesMarketFilter} 
                        onChange={e => setSalesMarketFilter(e.target.value as any)}
                        className="border border-slate-300 rounded-lg px-3 py-1.5 bg-white text-sm font-bold focus:border-blue-500 outline-none shadow-sm"
                      >
                        <option value="all">{t("전체 (국내+해외)")}</option>
                        <option value="국내">{t("국내")}</option>
                        <option value="해외">{t("해외")}</option>
                      </select>
                    </div>

                    <div className="flex items-center gap-2 text-sm font-bold text-slate-700">
                      <span>{t("👤 담당자:")}</span>
                      <select 
                        value={salesManagerFilter} 
                        onChange={e => setSalesManagerFilter(e.target.value)}
                        className="border border-slate-300 rounded-lg px-3 py-1.5 bg-white text-sm font-bold focus:border-blue-500 outline-none shadow-sm"
                      >
                        <option value="all">{t("전체 담당자")}</option>
                        {managerList.map((m, i) => (
                          <option key={i} value={m}>{m}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <input
                    type="text"
                    placeholder={t("🔍 시리얼 번호, 품목명, 거래처명 검색...")}
                    value={salesSearch}
                    onChange={(e) => setSalesSearch(e.target.value)}
                    className="w-full md:w-80 px-4 py-2 border border-slate-300 rounded-xl text-sm focus:outline-none focus:border-blue-500 shadow-sm bg-white"
                  />
                </div>
              </div>

              <div className="bg-emerald-50 border border-emerald-200 px-6 py-3.5 rounded-xl flex justify-between items-center text-sm font-bold text-emerald-900">
                <span>{t("📊 조회 조건 합계 집계 (")}{filteredSalesRecords.length}{t("건)")}</span>
                <span className="text-xl font-black text-emerald-700">{t("총 ₩")}{filteredSalesTotalAmount.toLocaleString()} {' '}{t("원")}</span>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-xl max-h-[600px] overflow-y-auto">
                <table className="w-full text-left text-sm whitespace-nowrap">
                  <thead className="sticky top-0 bg-slate-100 text-slate-700 shadow-sm z-10">
                    <tr>
                      <th className="p-4">{t("매출일자")}</th>
                      <th className="p-4">{t("판매 시리얼")}</th>
                      <th className="p-4">{t("품목명")}</th>
                      <th className="p-4">{t("거래처명")}</th>
                      <th className="p-4">{t("담당자")}</th>
                      <th className="p-4">{t("구분")}</th>
                      <th className="p-4 text-right">{t("매출액 (KRW)")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSalesRecords.map((s, idx) => (
                      <tr key={s.id || idx} onClick={() => handleSearch(undefined, s.serial_number)} className="border-b border-slate-100 hover:bg-emerald-50 cursor-pointer transition">
                        <td className="p-4 text-slate-500 font-mono font-medium">{s.sales_date}</td>
                        <td className="p-4 font-mono font-black text-blue-700">{s.serial_number}</td>
                        <td className="p-4 text-slate-700 font-medium truncate max-w-xs">{s.item_name || '-'}</td>
                        <td className="p-4 font-bold text-slate-800">{s.customer_name}</td>
                        <td className="p-4 text-slate-600 font-bold">{s.manager || t("미지정")}</td>
                        <td className="p-4"><span className={`px-3 py-1.5 rounded-lg text-xs font-black shadow-sm border ${s.item_type === '서비스' ? 'bg-amber-50 border-amber-200 text-amber-800' : s.item_type === '상품' ? 'bg-blue-50 border-blue-200 text-blue-800' : 'bg-emerald-50 border-emerald-200 text-emerald-800'}`}>{s.item_type || t("제품")} ({s.market_type || t("국내")})</span></td>
                        <td className="p-4 text-right font-black text-slate-900 text-base">{Number(s.amount || 0).toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 서비스 현황 */}
          {activeTab === 'install' && (
            <InstallationsTab dealers={dealers} myName={myName} isAdmin={myRole === 'hq_admin'} myUserId={session?.user?.id} userNames={userNames}
              reloadKey={installReload} onOpenSerial={sn => handleSearch(undefined, sn)} />
          )}

          {activeTab === 'exploded' && !isDealer && canMenu('exploded') && <ExplodedView isAdmin={myRole === 'hq_admin'} />}
          {activeTab === 'pricelist' && canMenu('pricelist') && (
            <PriceListTab isDealer={isDealer} canEdit={!isDealer} />
          )}
          {activeTab === 'tradein' && !isDealer && canMenu('tradein') && (
            <TradeInsTab dealers={dealers} isAdmin={myRole === 'hq_admin'} myUserId={session?.user?.id} userNames={userNames} />
          )}
          {activeTab === 'dealers' && (
            <div className="space-y-4">
              <div className="flex gap-2">
                {([['dealers', "🏢 거래처"], ['hospitals', "🏥 병원 목록"]] as const).map(([k, l]) => (
                  <button key={k} onClick={() => setDealersView(k)} className={`px-5 py-2.5 rounded-xl border text-sm font-bold transition ${dealersView === k ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}>{t(l)}</button>
                ))}
              </div>
              {dealersView === 'dealers'
                ? <DealersTab isAdmin={myRole === 'hq_admin'} onChanged={reloadDealers} />
                : <HospitalsPanel isAdmin={myRole === 'hq_admin'} dealers={dealers} onChanged={loadServiceData} />}
            </div>
          )}

          {activeTab === 'dealerhome' && isDealer && (
            <DealerHome dealerName={myDealerInfo?.name || ''} equipments={equipments} cases={allServiceCases} complaints={complaintDocs}
              onGo={tab => setActiveTab(tab)} onOpenSerial={sn => handleSearch(undefined, sn)} onOpenCase={c => openReport(c)}
              onOpenComplaint={d => setComplaintViewer(d)} onNewComplaint={() => setComplaintEditor({})} />
          )}
          {activeTab === 'complaints' && (
            <ComplaintsTab docs={complaintDocs} isDealer={isDealer} dealers={dealers} mrCounts={relCounts.byComplaint} commentCounts={commentCounts}
              onCreate={() => setComplaintEditor({})} onOpen={d => setComplaintViewer(d)} />
          )}
          {activeTab === 'mr' && !isDealer && (
            <DocsTab docs={mrDocs} onlyMr linkCounts={linkCounts} commentCounts={commentCounts} complaintCounts={relCounts.byMr} onOpen={d => setDocViewer(d)} onCreateMr={createMr} />
          )}

          {activeTab === 'service' && (
            <div className="space-y-6 animate-fade-in">
              <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200">
                <div className="flex justify-between items-center mb-6">
                  <div className="flex items-center gap-3">
                    <h3 className="text-xl font-black text-slate-800">{t("글로벌 서비스 A/S 현황")}</h3>
                    <span className="text-sm bg-rose-50 text-rose-700 px-4 py-1.5 rounded-lg font-bold border border-rose-100">{t("총")}{' '}{allServiceCases.length}{t("건")}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <button onClick={() => { if (copiedFrom) { setCopiedFrom(null); setNewLinkIds([]); setServiceForm({         hospital_name: '', hospital_id: null, hospital_dept: '', hospital_manual: false, contact_person: '', contact_phone: '', email: '',         symptom: '', problem_description: '', priority: 'Medium', classification: 'warranty in',         cause_code: 'X', action_code: 'PC00', remark: '', region: '', dealer_code: '', country_code: '', mek_category: 'service', mek_doc_no: '', customer_request: '', medical_opinion: '', received_date: '', quote_date: '', withResult: false, cause_analysis: '', repair_info: '', repair_period: '', processing_date: '', repair_cost: '', inspector: '', submitQa: true       }) } setNewServiceSn(''); setAutoFetchedInfo({ hospital_name: '', product_model: '', isWarrantyIn: true }); setShowNewServiceModal(true); }} className="bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold px-5 py-2.5 rounded-lg transition shadow-sm flex items-center gap-2">
                      
                      {t("🛠️ 신규 서비스 접수")}
                    </button>
                    <button onClick={exportServiceExcel} className="bg-slate-800 hover:bg-slate-900 text-white text-sm font-bold px-5 py-2.5 rounded-lg transition shadow-sm flex items-center gap-2">
                      
                      {t("📥 서비스 이력 엑셀")}{selectedCaseIds.length ? ` (${selectedCaseIds.length}${t("건")})` : ''}
                    </button>
                  </div>
                </div>
                {/* 🔧 처리 상태 필터 */}
                <div className="flex flex-wrap items-center gap-2 mb-2 text-xs font-bold">
                  <span className="text-slate-500 mr-1">{t("처리 상태")}:</span>
                  {(['all', 'open', 'closed'] as const).map(k => {
                    const cnt = k === 'all' ? allServiceCases.length : allServiceCases.filter(c => k === 'open' ? c.status !== 'Closed' : c.status === 'Closed').length
                    return (
                      <button key={k} onClick={() => setStatusFilter(k)} className={`px-3 py-1.5 rounded-lg border transition ${statusFilter === k ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}>
                        {k === 'all' ? t("전체") : k === 'open' ? t("접수") : t("처리완료")} <span className="opacity-70">{cnt}</span>
                      </button>
                    )
                  })}
                </div>
                {/* ✅ 품질보증그룹 결재 상태 필터 */}
                <div className="flex flex-wrap items-center gap-2 mb-4 text-xs font-bold">
                  {!isDealer && <span className="text-slate-500 mr-1">{t("QA 결재")}:</span>}
                  {!isDealer && (['all', 'pending', 'reviewed', 'rejected', 'approved', 'none'] as const).map(k => {
                    const cnt = k === 'all' ? allServiceCases.length : allServiceCases.filter(c => (c.qa_status || 'none') === k).length
                    return (
                      <button key={k} onClick={() => setQaFilter(k)} className={`px-3 py-1.5 rounded-lg border transition ${qaFilter === k ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}>
                        {k === 'all' ? t("전체") : t(QA_STATUS[k].label)} <span className="opacity-70">{cnt}</span>
                      </button>
                    )
                  })}
                  <input value={caseSearch} onChange={e => setCaseSearch(e.target.value)} placeholder={t("🔎 접수번호 / 시리얼 / 병원 / 증상 검색")}
                    className="ml-2 border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-normal w-64 focus:border-blue-400 outline-none" />
                  {caseSearch && <span className="text-slate-500">{visibleCases.length}{t("건")}</span>}
                  <span className="text-slate-500 ml-2">{t("접수일")}:</span>
                  <input type="date" value={caseDateFrom} onChange={e => setCaseDateFrom(e.target.value)} className="border border-slate-200 rounded-lg px-2 py-1 text-xs font-normal" />
                  <span className="text-slate-400">~</span>
                  <input type="date" value={caseDateTo} onChange={e => setCaseDateTo(e.target.value)} className="border border-slate-200 rounded-lg px-2 py-1 text-xs font-normal" />
                  {(caseDateFrom || caseDateTo) && <button onClick={() => { setCaseDateFrom(''); setCaseDateTo('') }} className="px-2 py-1 rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50">{t("기간 초기화")}</button>}
                  {isQaApprover && (
                    <div className="ml-auto flex items-center gap-2">
                      <span className="text-slate-500">{t("선택")} {selectedCaseIds.length}{t("건")}</span>
                      <button disabled={qaSaving || selectedCaseIds.length === 0} onClick={() => handleBulkQa('rejected')} className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white disabled:opacity-40">{t("선택 일괄 반려")}</button>
                      {isFinalApprover
                        ? <button disabled={qaSaving || selectedCaseIds.length === 0} onClick={() => handleBulkQa('approved')} className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-40">{t("✅ 선택 일괄 최종 승인")}</button>
                        : <button disabled={qaSaving || selectedCaseIds.length === 0} onClick={() => handleBulkQa('reviewed')} className="px-4 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white disabled:opacity-40">{t("☑️ 선택 일괄 검토 완료")}</button>}
                    </div>
                  )}
                </div>
                {isQaApprover && <p className="text-[11px] text-slate-500 -mt-2 mb-3">{t("단순건은 체크해서 일괄 승인하고, 고객불만·MR 연계 건은 '레포트 보기'로 내용을 확인하면서 개별 결재하는 것을 권장합니다.")} {t("'결재 전' 건도 체크하면 상신과 동시에 결재됩니다.")} {t("접수 상태(처리완료 전)인 건은 결재할 수 없습니다.")}</p>}
                <div className="overflow-x-auto border border-slate-200 rounded-xl max-h-[calc(100vh-300px)] min-h-[400px] overflow-y-auto">
                  <table className="w-full text-left text-sm whitespace-nowrap">
                    <thead className="sticky top-0 bg-slate-100 text-slate-700 shadow-sm z-10">
                      <tr>{(() => {
                        const ids = visibleCases.map(c => c.id)
                        const allOn = ids.length > 0 && ids.every(id => selectedCaseIds.includes(id))
                        return <th className="p-4"><input type="checkbox" title={t("목록 전체 선택 (엑셀 다운로드 / 일괄 결재)")} disabled={ids.length === 0} checked={allOn} onChange={() => setSelectedCaseIds(allOn ? [] : ids)} /></th>
                      })()}<th className="p-4 cursor-pointer select-none hover:text-blue-700" onClick={() => setCaseSortAsc(v => !v)} title={t("클릭하여 정렬 순서 변경")}>{t("접수일")} {caseSortAsc ? '▲' : '▼'}</th><th className="p-4">{t("구분")}</th><th className="p-4">{t("접수번호")}</th><th className="p-4">{t("시리얼 번호")}</th><th className="p-4">{t("대리점 / 병원")}</th><th className="p-4">{t("대표증상원인")}</th><th className="p-4">{t("대표처리구분")}</th><th className="p-4">{t("상태")}</th><th className="p-4">{t("처리일")}</th><th className="p-4">{t("워런티 구분")}</th><th className="p-4">{t("증상 및 요청사항")}</th><th className="p-4">{t("연계 구분")}</th><th className="p-4">{t("QA 결재")}</th><th className="p-4">{t("최종 수정")}</th><th className="p-4">{t("레포트 출력")}</th></tr>
                    </thead>
                    <tbody>
                      {visibleCases.map((sc) => {
                        const causeLabel = CAUSE_CLASSIFICATIONS.find(x => x.code === sc.cause_code)?.label || sc.cause_code || '미분류'
                        const actionLabel = ACTION_CLASSIFICATIONS.find(x => x.code === sc.action_code)?.label || sc.action_code || '미결정'
                        return (
                          <tr key={sc.id} className="border-b border-slate-100 hover:bg-rose-50 transition">
                            <td className="p-4"><input type="checkbox" checked={selectedCaseIds.includes(sc.id)}
                              onChange={e => setSelectedCaseIds(e.target.checked ? [...selectedCaseIds, sc.id] : selectedCaseIds.filter(x => x !== sc.id))} /></td>
                            <td className="p-4 font-mono font-bold text-slate-800">{caseDate(sc) || '-'}</td>
                            <td className="p-4">{(() => { const rg = regionOf(sc); return rg ? <span className={`px-2 py-0.5 rounded text-xs font-bold ${rg === 'domestic' ? 'bg-emerald-50 text-emerald-700' : 'bg-violet-50 text-violet-700'}`}>{t(REGION_KO[rg])}</span> : <span className="text-slate-400">-</span> })()}</td>
                            <td className="p-4 font-mono font-black text-rose-600 cursor-pointer hover:underline" onClick={() => openReport(sc)} title={t("클릭하여 내용 보기 / 수정")}>{sc.case_number}{commentCounts[sc.id] ? <span className="ml-1.5 text-[11px] font-sans font-bold text-slate-500 no-underline" title={t("댓글")}>💬{commentCounts[sc.id]}</span> : null}</td>
                            <td className="p-4 font-mono font-bold text-blue-700 cursor-pointer hover:underline" onClick={() => handleSearch(undefined, sc.serial_number)}>{sc.serial_number}</td>
                            <td className="p-4">
                              <div className="font-bold text-slate-800 truncate max-w-[220px]">{(() => { const dc = sc.dealer_code || eqBySn.get(sc.serial_number)?.dealer_code; return dc ? (dealers[dc] || dc) : '-' })()}</div>
                              {sc.hospital_name ? <div className="text-xs text-slate-500 truncate max-w-[220px]">{sc.hospital_name}</div> : null}
                            </td>
                            <td className="p-4 font-medium text-slate-700"><span className="bg-slate-100 px-2.5 py-1 rounded text-xs border">{causeLabel}</span></td>
                            <td className="p-4 font-medium text-slate-700"><span className="bg-slate-100 px-2.5 py-1 rounded text-xs border">{actionLabel}</span></td>
                            <td className="p-4"><span className={`px-3 py-1 rounded-lg text-xs font-bold border shadow-sm ${sc.status==='Closed'?'bg-emerald-50 text-emerald-700 border-emerald-200':'bg-amber-50 text-amber-700 border-amber-200'}`}>{t(statusLabel(sc.status))}</span></td>
                            <td className="p-4 font-mono text-slate-600">{sc.processing_date || '-'}</td>
                            <td className="p-4"><span className={`px-2.5 py-1 rounded text-xs font-bold ${sc.classification==='warranty in'?'bg-blue-100 text-blue-800':'bg-slate-100 text-slate-700'}`}>{sc.classification==='warranty in'?t("Warranty In (무상)"):t("Warranty Out (유상)")}</span></td>
                            <td className="p-4 text-slate-800 font-medium truncate max-w-xs">{sc.symptom || sc.issue_description}</td>
                            <td className="p-4">
                              <span className={`px-2.5 py-1 rounded text-xs font-bold border ${sc.link_complaint ? 'bg-rose-50 text-rose-700 border-rose-200' : sc.link_mr ? 'bg-violet-50 text-violet-700 border-violet-200' : 'bg-slate-50 text-slate-500 border-slate-200'}`} title={[sc.complaint_ref, sc.mr_ref].filter(Boolean).join(' / ')}>{t(linkLabel(sc))}</span>
                              {catOf(sc) === 'vigilance' && <span className="ml-1 px-2 py-1 rounded text-xs font-bold border bg-red-600 text-white border-red-600">{t("의료사고")}</span>}
                              {sc.mek_category === 'feedback' && <span className="ml-1 px-2 py-1 rounded text-xs font-bold border bg-sky-50 text-sky-700 border-sky-200">Feedback</span>}
                            </td>
                            <td className="p-4">
                              <span className={`px-2.5 py-1 rounded text-xs font-bold border ${QA_STATUS[sc.qa_status || 'none'].cls}`}>{t(QA_STATUS[sc.qa_status || 'none'].label)}</span>
                              {!isDealer && sc.qa_status !== 'approved' && <div className={`mt-1.5 text-[11px] font-medium ${stageOf(sc).cls}`}>→ {t(stageOf(sc).next)}</div>}
                            </td>
                            <td className="p-4 text-xs text-slate-500">
                              <div className="font-bold text-slate-700">{whoName(sc.updated_by || sc.created_by)}</div>
                              <div className="font-mono">{fmtDT(sc.updated_at || sc.created_at)}</div>
                            </td>
                            <td className="p-4">
                              <button onClick={() => openReport(sc)} className="bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 font-bold px-3 py-1.5 rounded-lg text-xs shadow-sm flex items-center gap-1">
                                
                                {t("📄 레포트 보기")}
                              </button>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* 📤 신규 SW / 매뉴얼 등록 모달 */}
      {showUploadDownloadModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fade-in">
          <div className="bg-white rounded-3xl max-w-xl w-full p-8 shadow-2xl border border-slate-200">
            <div className="flex justify-between items-center mb-6 border-b pb-4">
              <h3 className="text-xl font-black text-slate-800">{t("📤 신규 SW / 기술 자료 등록")}</h3>
              <button onClick={() => setShowUploadDownloadModal(false)} className="text-slate-400 hover:text-slate-700 text-2xl font-bold">✖</button>
            </div>

            <form onSubmit={handleUploadDownloadSubmit} className="space-y-4 text-sm">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{t("대상 제품 (Product)")}</label>
                  <select 
                    value={downloadUploadForm.product} 
                    onChange={e => setDownloadUploadForm({...downloadUploadForm, product: e.target.value})}
                    className="w-full border border-slate-300 rounded-xl p-2.5 font-bold"
                  >
                    {DOWNLOAD_PRODUCTS.map(p => (
                      <option key={p} value={p}>{p}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{t("카테고리")}</label>
                  <select 
                    value={downloadUploadForm.category} 
                    onChange={e => {
                      const cat = e.target.value
                      setDownloadUploadForm({
                        ...downloadUploadForm, 
                        category: cat,
                        type: cat === 'sw' ? 'Main' : '유저 매뉴얼'
                      })
                    }}
                    className="w-full border border-slate-300 rounded-xl p-2.5 font-bold"
                  >
                    <option value="sw">{t("💻 소프트웨어 / 펌웨어 (.zip)")}</option>
                    <option value="manual">{t("📚 기술 문서 / 매뉴얼 (.pdf)")}</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{t("세부 종류 (Type)")}</label>
                  <select 
                    value={downloadUploadForm.type} 
                    onChange={e => setDownloadUploadForm({...downloadUploadForm, type: e.target.value})}
                    className="w-full border border-slate-300 rounded-xl p-2.5 font-bold"
                  >
                    {downloadUploadForm.category === 'sw' ? (
                      SW_TYPES.map(x => <option key={x} value={x}>{x}</option>)
                    ) : (
                      MANUAL_TYPES.map(x => <option key={x} value={x}>{t(x)}</option>)
                    )}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{t("버전 (Version / Rev)")}</label>
                  <input 
                    type="text" 
                    required 
                    placeholder={t("예: v1.05.00 또는 Rev.01")} 
                    value={downloadUploadForm.version} 
                    onChange={e => setDownloadUploadForm({...downloadUploadForm, version: e.target.value})}
                    className="w-full border border-slate-300 rounded-xl p-2.5 font-bold" 
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">{t("설명 (Description)")}</label>
                <input 
                  type="text" 
                  placeholder={t("예: HFT700 최신 유공압 모듈 개선 버전")} 
                  value={downloadUploadForm.description} 
                  onChange={e => setDownloadUploadForm({...downloadUploadForm, description: e.target.value})}
                  className="w-full border border-slate-300 rounded-xl p-2.5" 
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">{t("파일 첨부 (.zip 또는 .pdf)")}</label>
                <input 
                  type="file" 
                  required
                  accept=".zip, .rar, .7z, .pdf"
                  onChange={e => setUploadingDownloadFile(e.target.files?.[0] || null)}
                  className="w-full text-xs border border-dashed border-slate-300 p-3 rounded-xl bg-slate-50 cursor-pointer" 
                />
              </div>

              <div className="flex justify-end gap-2 pt-4 border-t border-slate-100">
                <button type="button" onClick={() => setShowUploadDownloadModal(false)} className="px-5 py-2.5 bg-slate-100 font-bold rounded-xl text-slate-700">{t("취소")}</button>
                <button type="submit" disabled={uploading} className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 font-bold text-white rounded-xl shadow">
                  {uploading ? t("업로드 중...") : t("등록 완료")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 🏪 대리점 매출 이력 모달 팝업 */}
      {agencyModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fade-in">
          <div className="bg-white rounded-3xl max-w-3xl w-full p-8 shadow-2xl border border-slate-200 max-h-[85vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-6 border-b pb-4">
              <div>
                <h3 className="text-xl font-black text-slate-800">🏪 {agencyModal.name} - {currentYear}{t("년 부품/서비스 매출 이력")}</h3>
                <p className="text-xs text-slate-500 mt-1">{t("총")}{' '}{agencyModal.records.length}{t("건의 매출 내역이 조회되었습니다.")}</p>
              </div>
              <button onClick={() => setAgencyModal(null)} className="text-slate-400 hover:text-slate-700 text-2xl font-bold">✖</button>
            </div>

            {agencyModal.records.length === 0 ? (
              <p className="text-center text-slate-400 py-8 font-medium">{t("올해 등록된 매출 내역이 없습니다.")}</p>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left text-sm whitespace-nowrap">
                  <thead className="bg-slate-100 text-slate-700">
                    <tr>
                      <th className="p-3">{t("매출일자")}</th>
                      <th className="p-3">{t("시리얼 번호")}</th>
                      <th className="p-3">{t("품목명")}</th>
                      <th className="p-3">{t("구분")}</th>
                      <th className="p-3 text-right">{t("매출액 (KRW)")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {agencyModal.records.map((r, i) => (
                      <tr key={i} className="border-b border-slate-100 hover:bg-slate-50">
                        <td className="p-3 font-mono text-slate-600">{r.sales_date}</td>
                        <td className="p-3 font-mono font-bold text-blue-700">{r.serial_number}</td>
                        <td className="p-3 font-medium text-slate-800">{r.item_name || '-'}</td>
                        <td className="p-3"><span className="bg-blue-50 text-blue-700 px-2 py-0.5 rounded text-xs border border-blue-200 font-bold">{r.item_type || t("서비스")}</span></td>
                        <td className="p-3 text-right font-black text-slate-900">₩{Number(r.amount || 0).toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex justify-end pt-6 border-t border-slate-100 mt-6">
              <button onClick={() => setAgencyModal(null)} className="px-6 py-2.5 bg-slate-800 hover:bg-slate-900 text-white font-bold rounded-xl transition shadow">{t("닫기")}</button>
            </div>
          </div>
        </div>
      )}

      {/* 🚨 고장 증상 건수 상세 모달 팝업 */}
      {issueCasesModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fade-in">
          <div className="bg-white rounded-3xl max-w-4xl w-full p-8 shadow-2xl border border-slate-200 max-h-[85vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-6 border-b pb-4">
              <div>
                <h3 className="text-xl font-black text-slate-800">🚨 {issueCasesModal.title} {' '}{t("(총")}{' '}{issueCasesModal.cases.length}{t("건)")}</h3>
                <p className="text-xs text-slate-500 mt-1">{t("해당 고장 증상으로 접수된 A/S 상세 건 목록입니다.")}</p>
              </div>
              <button onClick={() => setIssueCasesModal(null)} className="text-slate-400 hover:text-slate-700 text-2xl font-bold">✖</button>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left text-sm whitespace-nowrap">
                <thead className="bg-slate-100 text-slate-700">
                  <tr>
                    <th className="p-3">{t("접수번호")}</th>
                    <th className="p-3">{t("시리얼 번호")}</th>
                    <th className="p-3">{t("병원/대리점")}</th>
                    <th className="p-3">{t("상태")}</th>
                    <th className="p-3">{t("증상 및 요청사항")}</th>
                    <th className="p-3">{t("레포트")}</th>
                  </tr>
                </thead>
                <tbody>
                  {issueCasesModal.cases.map((sc, i) => (
                    <tr key={i} className="border-b border-slate-100 hover:bg-rose-50/50">
                      <td className="p-3 font-mono font-black text-rose-600">{sc.case_number}</td>
                      <td className="p-3 font-mono font-bold text-blue-700">{sc.serial_number}</td>
                      <td className="p-3 font-bold text-slate-800">{sc.hospital_name || '-'}</td>
                      <td className="p-3"><span className={`px-2.5 py-0.5 rounded text-xs font-bold border ${sc.status==='Closed'?'bg-emerald-50 text-emerald-700 border-emerald-200':'bg-amber-50 text-amber-700 border-amber-200'}`}>{t(statusLabel(sc.status))}</span></td>
                      <td className="p-3 font-medium text-slate-800 truncate max-w-xs">{sc.symptom || sc.issue_description}</td>
                      <td className="p-3">
                        <button 
                          onClick={() => openReport(sc)}
                          className="bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 font-bold px-2.5 py-1 rounded text-xs shadow-sm"
                        >
                          
                          {t("📄 보기")}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end pt-6 border-t border-slate-100 mt-6">
              <button onClick={() => setIssueCasesModal(null)} className="px-6 py-2.5 bg-slate-800 hover:bg-slate-900 text-white font-bold rounded-xl transition shadow">{t("닫기")}</button>
            </div>
          </div>
        </div>
      )}

      {/* 🛠️ 신규 서비스 접수 모달 */}
      {showNewServiceModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fade-in">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-8 shadow-2xl border border-slate-200 max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-6 sticky -top-8 z-30 bg-white -mt-8 pt-8 pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-2xl font-black text-slate-800 flex items-center gap-3">{t("🛠️ 신규 서비스 접수")}</h3>
                <p className="text-xs text-slate-500 mt-1">{t("접수자")}: <b className="text-slate-700">{myDisplay || myName}</b> · {t("로그인한 계정으로 자동 기록됩니다.")}</p>
              </div>
              <button onClick={() => setShowNewServiceModal(false)} className="flex items-center gap-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 border border-slate-200 rounded-lg px-3 py-1.5 text-sm font-bold whitespace-nowrap">{t("닫기")} <span className="text-base leading-none">✕</span></button>
            </div>

            <form onSubmit={handleSubmitNewService} className="space-y-6 text-sm">
              {copiedFrom !== null && (
                <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-xl px-4 py-3 text-xs">
                  <b>📋 {t("복사한 접수")}: {copiedFrom || '-'}</b> · {t("시리얼 번호만 입력하면 됩니다. 병원·대리점·워런티는 시리얼 기준으로 다시 확인하고, 첨부파일·교체부품 LOT·처리일은 건마다 새로 입력하세요.")}
                </div>
              )}
              <p className="text-xs text-slate-500"><span className="text-rose-500">*</span> {t("표시는 필수 입력 항목입니다.")}</p>
              <div className="bg-blue-50/50 p-5 rounded-2xl border border-blue-100 space-y-3">
                <label className="block font-black text-blue-900">{t("1. 장비 시리얼 번호 (Serial No.) 입력")} <span className="text-rose-500">*</span></label>
                {!isDealer && (
                  <div className="space-y-3">
                    <div className="flex gap-2">
                      {([[false, "시리얼로 찾기"], [true, "🏥 병원으로 찾기"]] as const).map(([v, l]) => (
                        <button key={l} type="button" onClick={() => setFindByHospital(v)}
                          className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition ${findByHospital === v ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}>{t(l)}</button>
                      ))}
                    </div>
                    {findByHospital && (
                      <div className="space-y-3 bg-white rounded-xl border border-blue-200 p-3">
                        <HospitalPicker value={{ id: serviceForm.hospital_id, name: serviceForm.hospital_name }} dealers={dealers} countryCode={serviceForm.country_code}
                          onChange={v => setServiceForm(prev => ({ ...prev, hospital_id: v.id, hospital_name: v.name, hospital_manual: !!v.name }))}
                          className="w-full border-2 border-slate-200 rounded-xl px-4 py-2.5 font-bold focus:border-blue-500 outline-none" />
                        {serviceForm.hospital_id && <HospitalEquipments hospitalId={serviceForm.hospital_id} selected={newServiceSn.trim().toUpperCase()} onPick={handleAutoFetchServiceInfo} />}
                      </div>
                    )}
                  </div>
                )}
                <input 
                  type="text" 
                  required
                  placeholder={t("예: HFT700UA1B0870 또는 MV2000ZA1D0073")} 
                  value={newServiceSn} 
                  onChange={(e) => handleAutoFetchServiceInfo(e.target.value)} 
                  className="w-full border-2 border-blue-200 rounded-xl px-5 py-3 font-mono font-bold uppercase focus:border-blue-600 outline-none text-base"
                />
                
                {newServiceSn.trim() && (
                  <div className="grid grid-cols-2 gap-3 text-xs bg-white p-4 rounded-xl border border-blue-200 mt-2">
                    <div><span className="text-slate-500">{t("조회 모델:")}</span> <strong className="text-slate-800">{autoFetchedInfo.product_model}</strong></div>
                    <div><span className="text-slate-500">{t("출고처(대리점):")}</span> <strong className="text-blue-700">{autoFetchedInfo.dealer_code ? `${dealers[autoFetchedInfo.dealer_code] || ''} (${autoFetchedInfo.dealer_code})` : t("생산이력에 없음 (접수 시 자동 등록)")}</strong></div>
                    <div className="col-span-2 pt-1 border-t flex items-center justify-between">
                      <span className="text-slate-500">{t("자동 워런티 판별:")}</span>
                      {autoFetchedInfo.warranty_unknown
                        ? <span className="px-2.5 py-0.5 rounded font-black text-xs bg-amber-100 text-amber-800">{t("⚠ 판단 불가 — 보증 여부를 직접 선택하세요")}</span>
                        : <span className={`px-2.5 py-0.5 rounded font-black text-xs ${autoFetchedInfo.isWarrantyIn ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>
                        {autoFetchedInfo.isWarrantyIn ? t("✓ Warranty In (무상보증 이내)") : t("✕ Warranty Out (보증기간 경과/유상)")}
                      </span>}
                    </div>
                    {autoFetchedInfo.warranty_end && (
                      <div className="col-span-2 text-[11px] text-slate-500 text-right">~{autoFetchedInfo.warranty_end} · {t(BASIS_LABEL[autoFetchedInfo.warranty_basis || 'shipment'])}</div>
                    )}
                  </div>
                )}
              </div>

              {/* MSM 표준 분류 항목 선택 */}
              <div className="grid grid-cols-2 gap-4 bg-slate-50 p-4 rounded-2xl border border-slate-200">
                <div>
                  <label className="block font-bold text-slate-800 mb-1">{t("대표증상원인 (고장원인중분류)")}</label>
                  <select 
                    value={serviceForm.cause_code} 
                    onChange={e => setServiceForm({...serviceForm, cause_code: e.target.value})} 
                    className="w-full border-2 border-slate-200 rounded-xl px-3 py-2 bg-white font-bold focus:border-blue-500 outline-none"
                  >
                    {CAUSE_CLASSIFICATIONS.map(c => (
                      <option key={c.code} value={c.code}>[{c.code}] {t(c.label)}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-800 mb-1">{t("대표처리구분 (ASCODE)")}</label>
                  <select 
                    value={serviceForm.action_code} 
                    onChange={e => setServiceForm({...serviceForm, action_code: e.target.value})} 
                    className="w-full border-2 border-slate-200 rounded-xl px-3 py-2 bg-white font-bold focus:border-blue-500 outline-none"
                  >
                    {ACTION_CLASSIFICATIONS.map(a => (
                      <option key={a.code} value={a.code}>[{a.code}] {t(a.label)}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{t("접수일")} <span className="text-[11px] font-normal text-slate-400">{t("기본은 오늘 — 지난 건을 늦게 등록할 때는 실제 접수일로 바꿔 주세요.")}</span></label>
                  <input type="date" value={serviceForm.received_date || new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' })} onChange={e => setServiceForm({ ...serviceForm, received_date: e.target.value })} className="border-2 border-slate-200 rounded-xl px-4 py-2.5 font-bold" />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{t("견적일")} <span className="text-[11px] font-normal text-slate-400">{t("비우면 접수일과 같게 저장 — 수리 기간 계산 기준")}</span></label>
                  <input type="date" value={serviceForm.quote_date || serviceForm.received_date || new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' })} onChange={e => setServiceForm({ ...serviceForm, quote_date: e.target.value })} className="border-2 border-slate-200 rounded-xl px-4 py-2.5 font-bold" />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">{t("국내 / 해외 구분")} <span className="text-rose-500">*</span> <span className="text-[11px] font-normal text-slate-400">{t("출고처 정보로 자동 선택되며, 바꿀 수 있습니다.")}</span></label>
                <div className="flex gap-2">
                  {(['domestic', 'overseas'] as const).map(k => (
                    <button key={k} type="button" onClick={() => setServiceForm({ ...serviceForm, region: k })}
                      className={`flex-1 py-2.5 rounded-xl border-2 font-bold transition ${serviceForm.region === k ? (k === 'domestic' ? 'bg-emerald-600 border-emerald-600 text-white' : 'bg-violet-600 border-violet-600 text-white') : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                      {t(REGION_KO[k])}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{t("무상 / 유상")} <span className="text-rose-500">*</span> <span className="text-[11px] font-normal text-slate-400">{t("보증기간과 다르게 처리할 수 있습니다.")}</span></label>
                  <div className="flex gap-2">
                    {(['warranty in', 'warranty out'] as const).map(k => (
                      <button key={k} type="button" onClick={() => setServiceForm({ ...serviceForm, classification: k })}
                        className={`flex-1 py-2.5 rounded-xl border-2 font-bold transition ${serviceForm.classification === k ? (k === 'warranty in' ? 'bg-blue-600 border-blue-600 text-white' : 'bg-slate-700 border-slate-700 text-white') : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                        {k === 'warranty in' ? t("무상 (Warranty In)") : t("유상 (Warranty Out)")}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{t("처리 대리점")} <span className="text-rose-500">*</span> <span className="text-[11px] font-normal text-slate-400">{isDealer ? '' : t("본사 직접 처리 시 맨 위 '본사' 선택")}</span></label>
                  {isDealer ? (
                    <div className="w-full border-2 border-slate-100 bg-slate-50 rounded-xl px-4 py-2.5 font-bold text-slate-700">{myDealerInfo?.name || '-'}</div>
                  ) : <DealerPicker dealers={dealers} value={serviceForm.dealer_code}
                    onChange={code => {
                      const rg = code ? dealerRegions[code] : ''
                      setServiceForm({ ...serviceForm, dealer_code: code, region: rg === 'domestic' || rg === 'overseas' ? rg : serviceForm.region, country_code: (code && dealerCountries[code]) || serviceForm.country_code })
                    }}
                    className="w-full border-2 border-slate-200 rounded-xl px-4 py-2.5 font-bold focus:border-blue-500 outline-none" />}
                </div>
              </div>

              {/* 🆕 국가코드 */}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{t("국가코드")} <span className="text-rose-500">*</span> <span className="text-[11px] font-normal text-slate-400">{t("대리점 정보로 자동 선택되며, 바꿀 수 있습니다.")}</span></label>
                  <select value={serviceForm.country_code} onChange={e => setServiceForm({ ...serviceForm, country_code: e.target.value })}
                    className="w-full border-2 border-slate-200 rounded-xl px-4 py-2.5 font-bold bg-white focus:border-blue-500 outline-none">
                    <option value="">-</option>
                    {ALPHA3_OPTIONS.map(c => <option key={c.a3} value={c.a3}>{c.a3} · {lang === 'ko' ? c.ko : c.en}</option>)}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{t("병원명")} <span className="text-rose-500">*</span></label>
                  {isDealer
                    ? <input type="text" value={serviceForm.hospital_name} onChange={e => setServiceForm({...serviceForm, hospital_name: e.target.value})} className="w-full border-2 border-slate-200 rounded-xl px-4 py-2.5 font-bold" />
                    : <HospitalPicker value={{ id: serviceForm.hospital_id, name: serviceForm.hospital_name }} dealers={dealers} countryCode={serviceForm.country_code} allowUnknown
                        onChange={v => setServiceForm(prev => ({ ...prev, hospital_id: v.id, hospital_name: v.name, hospital_manual: !!v.name }))}
                        className="w-full border-2 border-slate-200 rounded-xl px-4 py-2.5 font-bold focus:border-blue-500 outline-none" />}
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{t("부서")}</label>
                  <input type="text" placeholder={t("예: 방사선과, 수술실")} value={serviceForm.hospital_dept} onChange={e => setServiceForm({...serviceForm, hospital_dept: e.target.value})} className="w-full border-2 border-slate-200 rounded-xl px-4 py-2.5" />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{t("담당자")}</label>
                  <input type="text" placeholder={t("예: Terry Wang")} value={serviceForm.contact_person} onChange={e => setServiceForm({...serviceForm, contact_person: e.target.value})} className="w-full border-2 border-slate-200 rounded-xl px-4 py-2.5" />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{t("연락처")}</label>
                  <input type="text" placeholder={t("예: 010-0000-0000")} value={serviceForm.contact_phone} onChange={e => setServiceForm({...serviceForm, contact_phone: e.target.value})} className="w-full border-2 border-slate-200 rounded-xl px-4 py-2.5" />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{t("이메일")}</label>
                  <input type="email" placeholder={t("예: Terry.wang@symbiomed.com")} value={serviceForm.email} onChange={e => setServiceForm({...serviceForm, email: e.target.value})} className="w-full border-2 border-slate-200 rounded-xl px-4 py-2.5" />
                </div>
              </div>

              <div className="space-y-4 border-t border-slate-100 pt-4">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{t("주요 고장 증상")} <span className="text-rose-500">*</span></label>
                  <input type="text" required placeholder={t("예: Humidifier Failure / Power Error")} value={serviceForm.symptom} onChange={e => setServiceForm({...serviceForm, symptom: e.target.value})} className="w-full border-2 border-slate-200 rounded-xl px-4 py-2.5 font-semibold" />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{t("접수 내용")} <span className="text-rose-500">*</span></label>
                  <textarea 
                    rows={6} 
                    placeholder={t("고장 현상(Symptom)과 특이사항을 상세히 기재해 주세요.\n- 언제부터 발생했나요?\n- 특정 에러 코드(Error Code)가 있나요?\n- 기타 특이사항:")} 
                    value={serviceForm.problem_description} 
                    onChange={e => setServiceForm({...serviceForm, problem_description: e.target.value})} 
                    className="w-full border-2 border-slate-200 rounded-xl px-4 py-2.5 resize-y leading-relaxed focus:border-blue-500 outline-none" 
                  />
                  <p className="text-[11px] text-slate-400 mt-1">{t("* 엔터(Enter)로 줄바꿈이 가능하며, 우측 하단을 드래그하여 입력창 크기를 조절할 수 있습니다.")}</p>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{t("환자 상태에 대한 의료진 의견")}{(serviceForm.mek_category === 'vigilance' || serviceForm.mek_category === 'complaint') && <span className="text-rose-500"> * <span className="text-[11px] font-normal">{t("(의료사고·고객불만 시 필수)")}</span></span>} <span className="text-[11px] font-normal text-slate-400">{t("환자 영향 여부 (예: 사용 중 환자 위해 없음)")}</span></label>
                  <textarea rows={2} value={serviceForm.medical_opinion} onChange={e => setServiceForm({ ...serviceForm, medical_opinion: e.target.value })}
                    className="w-full border-2 border-slate-200 rounded-xl px-4 py-2.5 resize-y focus:border-blue-500 outline-none" />
                </div>
                {!isDealer && (
                  <div className={`rounded-2xl border-2 p-4 ${serviceForm.mek_category === 'vigilance' ? 'border-red-400 bg-red-50/50' : 'border-slate-200 bg-slate-50'}`}>
                    <label className="block font-bold text-slate-800 mb-2">{t("MEK 검토 구분")} <span className="text-rose-500">*</span></label>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      {MEK_CATEGORIES.map(c => (
                        <label key={c.k} className={`flex items-start gap-2 rounded-xl border-2 px-3 py-2 cursor-pointer ${serviceForm.mek_category === c.k ? (c.k === 'vigilance' ? 'border-red-500 bg-white' : 'border-blue-500 bg-white') : 'border-slate-200 bg-white/60'}`}>
                          <input type="radio" name="mek_category" className="mt-1" checked={serviceForm.mek_category === c.k} onChange={() => setServiceForm({ ...serviceForm, mek_category: c.k })} />
                          <span><span className="font-bold">{lang === 'ko' ? c.ko : c.en}</span>{c.desc && <span className="block text-[11px] text-slate-500">{lang === 'ko' ? c.desc : c.descEn}</span>}</span>
                        </label>
                      ))}
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <span className="text-xs font-bold text-slate-600 shrink-0">{t("문서번호")}</span>
                      <input type="text" value={serviceForm.mek_doc_no} onChange={e => setServiceForm({ ...serviceForm, mek_doc_no: e.target.value })} placeholder={t("부작용 보고 / 고객불만 처리 문서번호 (있으면)")}
                        className="flex-1 border-2 border-slate-200 rounded-xl px-3 py-1.5 text-sm focus:border-blue-500 outline-none" />
                    </div>
                    {(serviceForm.mek_category === 'vigilance' || serviceForm.mek_category === 'complaint') && (
                      <p className={`text-xs font-bold mt-2 ${serviceForm.mek_category === 'vigilance' ? 'text-red-700' : 'text-rose-700'}`}>⚠️ {lang === 'ko' ? QM_NOTICE_KO : QM_NOTICE_EN} {t("(접수 시 알림 메일 자동 발송)")}</p>
                    )}
                  </div>
                )}

                {/* ✅ 현장 처리 완료 시: 처리 결과까지 함께 등록 */}
                <div className={`rounded-2xl border-2 p-4 ${serviceForm.withResult ? 'border-emerald-300 bg-emerald-50/40' : 'border-dashed border-slate-200'}`}>
                  <label className="flex items-center gap-2 font-black text-slate-800 cursor-pointer">
                    <input type="checkbox" checked={serviceForm.withResult} onChange={e => setServiceForm({ ...serviceForm, withResult: e.target.checked, processing_date: serviceForm.processing_date || new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }), inspector: serviceForm.inspector || myName })} />
                    {t("처리 결과도 함께 입력 (현장에서 처리 완료)")}
                  </label>
                  <p className="text-[11px] text-slate-500 mt-1 ml-6">{t("체크하지 않으면 '접수' 상태로 등록되고, 처리 결과는 나중에 레포트에서 입력합니다.")}</p>
                  {serviceForm.withResult && (
                    <div className="mt-4 space-y-3">
                      <div>
                        <label className="block font-bold text-slate-700 mb-1">{t("원인 분석")}</label>
                        <textarea rows={2} value={serviceForm.cause_analysis} onChange={e => setServiceForm({ ...serviceForm, cause_analysis: e.target.value })} className="w-full border-2 border-slate-200 rounded-xl px-4 py-2 resize-y focus:border-emerald-500 outline-none" />
                      </div>
                      <div>
                        <label className="block font-bold text-slate-700 mb-1">{t("수리 결과")} <span className="text-rose-500">*</span></label>
                        <textarea rows={5} value={serviceForm.repair_info} onChange={e => setServiceForm({ ...serviceForm, repair_info: e.target.value })} placeholder={t("예: 1. Main Board 교체\n2. 온도 설정 38℃ 확인, 정상 동작")} className="w-full border-2 border-slate-200 rounded-xl px-4 py-2 resize-y focus:border-emerald-500 outline-none" />
                      </div>
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                        <div>
                          <label className="block font-bold text-slate-700 mb-1 text-xs">{t("처리일")}</label>
                          <input type="date" value={serviceForm.processing_date} onChange={e => setServiceForm({ ...serviceForm, processing_date: e.target.value })} className="w-full border-2 border-slate-200 rounded-xl px-3 py-2" />
                        </div>
                        <div>
                          <label className="block font-bold text-slate-700 mb-1 text-xs">{t("수리 기간")} <span className="font-normal text-slate-400">({t("자동·내부용")})</span></label>
                          {(() => { const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }); const d = repairDays(serviceForm.quote_date || serviceForm.received_date || today, serviceForm.processing_date || today); return (
                            <div title={t("처리일 − 견적일(접수일). 당일 = 0일. 레포트에는 표시되지 않습니다.")} className="w-full border-2 border-slate-100 bg-slate-50 rounded-xl px-3 py-2 font-mono font-bold text-slate-600">{d === '' ? '-' : `${d}${t("일")}`}</div>
                          ) })()}
                        </div>
                        <div>
                          <label className="block font-bold text-slate-700 mb-1 text-xs">{t("수리비")} (₩)</label>
                          <input type="number" min={0} value={serviceForm.repair_cost} onChange={e => setServiceForm({ ...serviceForm, repair_cost: e.target.value })} className="w-full border-2 border-slate-200 rounded-xl px-3 py-2" />
                        </div>
                        <div>
                          <label className="block font-bold text-slate-700 mb-1 text-xs">{t("최종검수자")}</label>
                          <input type="text" value={serviceForm.inspector} onChange={e => setServiceForm({ ...serviceForm, inspector: e.target.value })} className="w-full border-2 border-slate-200 rounded-xl px-3 py-2" />
                        </div>
                      </div>
                      {!isDealer && <label className="flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
                        <input type="checkbox" checked={serviceForm.submitQa} onChange={e => setServiceForm({ ...serviceForm, submitQa: e.target.checked })} />
                        {t("등록과 동시에 품질보증그룹에 결재 상신")}
                      </label>}
                    </div>
                  )}
                </div>

                {/* 🔗 고객불만 / MR 연계 (본사 전용) */}
                {!isDealer && <LinkPicker docs={linkedDocs} linkedIds={newLinkIds}
                  onAdd={id => setNewLinkIds([...newLinkIds, id])} onRemove={id => setNewLinkIds(newLinkIds.filter(x => x !== id))}
                  onCreate={() => setDocEditor({ target: 'new' })} onOpen={openDoc} />}

                {/* 📷 사진/동영상 첨부 영역 */}
                <div className="border-t border-slate-100 pt-4 mt-4">
                  <label className="block font-bold text-slate-700 mb-1.5">
                    
                    {t("📷 증상 사진 및 동영상 첨부 (다중 선택 가능)")}
                    <span className="block text-[11px] font-normal text-slate-400 mt-0.5">{t("사진은 자동으로 줄여서 올라갑니다 (장당 약 0.3~0.8MB). 동영상은 1개당")} {MAX_VIDEO_MB}MB {t("이하")}</span>
                  </label>
                  <input 
                    type="file" 
                    multiple 
                    accept="image/*,video/*" 
                    onChange={(e) => {
                      const all = Array.from(e.target.files || []) as File[]
                      const big = all.filter(isTooBig)
                      if (big.length) alert(tooBigMessage(big.map(f => `${f.name} (${(f.size / 1048576).toFixed(0)}MB)`)))
                      setAttachedFiles(all.filter(f => !isTooBig(f)))
                    }}
                    className="w-full text-sm text-slate-500 file:mr-4 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-bold file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100 cursor-pointer border-2 border-dashed border-slate-200 p-2 rounded-xl"
                  />
                  <label className="block font-bold text-slate-700 mt-3 mb-1">{t("🔗 동영상 / 파일 링크 (Google Drive 등, 한 줄에 하나)")}</label>
                  <textarea rows={2} value={newMediaLinks} onChange={e => setNewMediaLinks(e.target.value)} placeholder="https://drive.google.com/file/d/..." className="w-full border-2 border-slate-200 rounded-xl px-3 py-2 text-xs font-mono" />
                  {attachedFiles.length > 0 && (
                    <div className="mt-2 text-xs text-blue-600 font-bold bg-blue-50 p-2 rounded-lg flex flex-wrap gap-2">
                      <span>{t("선택된 파일")}{' '}{attachedFiles.length}{t("개:")}</span>
                      {attachedFiles.map((f, i) => (
                        <span key={i} className="bg-white px-2 py-0.5 rounded border border-blue-200 text-slate-700">{f.name}</span>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-4 border-t border-slate-100">
                <button type="button" onClick={() => setShowNewServiceModal(false)} className="px-6 py-3 bg-slate-100 font-bold rounded-xl text-slate-700">{t("취소")}</button>
                <button type="submit" className="px-8 py-3 bg-blue-600 hover:bg-blue-700 font-bold text-white rounded-xl shadow-lg">{serviceForm.withResult ? t("접수 + 처리완료 등록") : t("접수 등록")}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 📄 MEKICS 공식 Service Report 모달 */}
      {reportModalCase && (
        <div id="report-root" className="fixed inset-0 bg-slate-900/70 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fade-in print:p-0 print:bg-white">
          <div
            style={{ resize: reportWide ? 'none' : 'both' }}
            className={`bg-white rounded-3xl p-6 md:p-8 shadow-2xl border border-slate-200 overflow-y-auto overflow-x-hidden min-w-[360px] min-h-[300px] print:max-w-none print:w-auto print:h-auto print:max-h-none print:overflow-visible print:shadow-none print:border-none print:rounded-none print:p-0 ${reportWide ? 'w-[98vw] h-[96vh] max-w-none' : 'w-[min(1100px,96vw)] max-w-[98vw] h-[92vh] max-h-[98vh]'}`}>
            
            <div className="flex flex-col gap-3 mb-6 border-b pb-4 print:hidden sticky -top-6 md:-top-8 z-30 bg-white -mt-6 md:-mt-8 pt-6 md:pt-8">
              <div className="flex flex-wrap items-center gap-3">
                <h3 className="text-xl font-black text-slate-800 whitespace-nowrap">📄 {R("MEKICS Official Service Report", "MEKICS 서비스 레포트")}</h3>
                <span className="bg-slate-100 text-slate-700 text-xs px-2.5 py-1 rounded font-mono font-bold whitespace-nowrap">{REPORT_FORM_NO[lang]}</span>
                <button onClick={closeReport} className="ml-auto flex items-center gap-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 border border-slate-200 rounded-lg px-3 py-1.5 text-sm font-bold whitespace-nowrap">{t("닫기")} <span className="text-base leading-none">✕</span></button>
              </div>
              {/* 🚦 진행 단계 (화면에만 표시, 인쇄 안 됨) */}
              {!isDealer && (() => {
                const st = stageOf(reportModalCase); const back = reportModalCase.qa_status === 'rejected'
                return (
                  <div className="print:hidden flex flex-wrap items-center gap-x-4 gap-y-2 my-3">
                    <ol className="flex items-center text-xs font-bold">
                      {STAGES.map((l, i) => (
                        <li key={l} className="flex items-center">
                          {i > 0 && <span className={`w-6 h-0.5 mx-1.5 ${i < st.done ? 'bg-emerald-500' : 'bg-slate-200'}`}></span>}
                          <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[11px] mr-1.5 ${i < st.done ? 'bg-emerald-500 text-white' : i === st.done ? (back ? 'bg-rose-500 text-white' : 'bg-amber-400 text-slate-900') : 'bg-slate-200 text-slate-500'}`}>{i < st.done ? '✓' : back && i === st.done ? '!' : i + 1}</span>
                          <span className={i < st.done ? 'text-emerald-700' : i === st.done ? 'text-slate-900' : 'text-slate-400'}>{t(l)}</span>
                        </li>
                      ))}
                    </ol>
                    <span className={`text-xs font-bold ${st.cls}`}>{st.done === 4 ? '' : `${t("다음")}: `}{t(st.next)}</span>
                  </div>
                )
              })()}
              <div className="flex items-center gap-3">
                {/* ✅ 결재 버튼 (권한 있는 계정만) */}
                {isQaApprover && (reportModalCase.qa_status === 'approved' ? (
                  isFinalApprover && <button disabled={qaSaving} onClick={() => handleQaDecision('pending')} className="bg-white border border-slate-300 hover:bg-slate-100 font-bold px-3 py-2 rounded-lg text-xs whitespace-nowrap">{t("승인 취소 (재검토)")}</button>
                ) : (
                  <>
                    <button disabled={qaSaving || !canActOn(reportModalCase.qa_status)} title={!canActOn(reportModalCase.qa_status) ? t("검토 대기 / 승인 대기 상태에서만 반려할 수 있습니다.") : ''} onClick={() => handleQaDecision('rejected')} className="bg-rose-600 hover:bg-rose-700 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold px-3 py-2 rounded-lg text-xs whitespace-nowrap">{t("반려")}</button>
                    {isFinalApprover
                      ? <button disabled={qaSaving} onClick={() => handleQaDecision('approved')} className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-3 py-2 rounded-lg text-xs whitespace-nowrap">{t("✅ 결재 승인")}</button>
                      : <button disabled={qaSaving || reportModalCase.qa_status === 'reviewed'} title={reportModalCase.qa_status === 'reviewed' ? t("승인 대기 — 최종 승인만 남았습니다") : ''} onClick={() => handleQaDecision('reviewed')} className="bg-sky-600 hover:bg-sky-700 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold px-3 py-2 rounded-lg text-xs whitespace-nowrap">{t("☑️ 검토 완료")}</button>}
                  </>
                ))}
                <span className={`px-3 py-1.5 rounded-lg text-xs font-bold border whitespace-nowrap ${QA_STATUS[reportModalCase.qa_status || 'none'].cls}`}>{t(QA_STATUS[reportModalCase.qa_status || 'none'].label)}</span>
                {!editMode && (
                  <button disabled={reportModalCase.qa_status === 'approved'} title={reportModalCase.qa_status === 'approved' ? t("QA 승인 완료 — 수정 불가") : ''} onClick={() => setEditMode(true)} className="bg-blue-600 hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold px-3 py-2 rounded-lg text-xs transition whitespace-nowrap">
                    {t("✏️ 레포트 수정")}
                  </button>
                )}
                {!editMode && !isDealer && (
                  <button onClick={() => handleCopyCase(reportModalCase)} title={t("같은 증상을 다른 시리얼로 접수 — 내용이 채워진 접수 창이 열립니다")} className="border border-blue-200 text-blue-700 hover:bg-blue-50 font-bold px-3 py-2 rounded-lg text-xs whitespace-nowrap">{t("📋 복사해서 새 접수")}</button>
                )}
                <button onClick={() => window.print()} className="bg-slate-900 hover:bg-slate-800 text-white font-bold px-3 py-2 rounded-lg text-xs transition shadow-md whitespace-nowrap">
                  
                  {t("🖨️ 인쇄 / PDF")}
                </button>
                {!editMode && canDeleteCase(reportModalCase) && (
                  <button onClick={handleDeleteCase} className="border border-rose-200 text-rose-600 hover:bg-rose-50 font-bold px-3 py-2 rounded-lg text-xs whitespace-nowrap">{t("🗑 삭제")}</button>
                )}
                <button onClick={() => setReportWide(!reportWide)} title={reportWide ? t("기본 크기") : t("화면 가득")} className="text-slate-500 hover:text-slate-800 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-bold whitespace-nowrap">{reportWide ? t("🗗 기본 크기") : t("⛶ 크게 보기")}</button>
              </div>
            </div>

            {/* 🕒 최종 수정 정보 */}
            <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-slate-500 mb-4 print:hidden">
              <span>{t("접수")}: <b className="text-slate-700">{whoName(reportModalCase.created_by)}</b> · {fmtDT(reportModalCase.created_at)}</span>
              <span>{t("최종 수정")}: <b className="text-slate-700">{whoName(reportModalCase.updated_by || reportModalCase.created_by)}</b> · {fmtDT(reportModalCase.updated_at || reportModalCase.created_at)}</span>
              {reportModalCase.qa_reviewed_at && <span>{t("QA 결재")}: <b className="text-slate-700">{reportModalCase.qa_reviewer || whoName(reportModalCase.qa_reviewed_by)}</b> · {fmtDT(reportModalCase.qa_reviewed_at)}</span>}
            </div>

            {/* ✏️ 편집 모드 안내 + 저장 */}
            {editMode && (
              <div className="sticky top-0 z-20 -mx-2 mb-4 bg-blue-600 text-white rounded-xl px-4 py-3 flex flex-wrap items-center gap-2 shadow-lg print:hidden">
                <span className="font-bold text-sm">{t("✏️ 편집 중 — 레포트의 파란 칸을 직접 수정하세요")}</span>
                {isDirty
                  ? <span className="bg-amber-400 text-slate-900 text-[11px] font-black px-2 py-0.5 rounded">● {t("저장 안 됨")} {changedEfKeys.length}{t("건")}</span>
                  : <span className="text-[11px] text-blue-100">{t("변경 없음")}</span>}
                <div className="ml-auto flex gap-2">
                  <button onClick={cancelEdit} className="bg-white/15 hover:bg-white/25 px-3 py-1.5 rounded-lg text-xs font-bold">{t("취소")}</button>
                  <button onClick={() => handleSaveReport(false)} className="bg-white text-blue-700 hover:bg-blue-50 px-4 py-1.5 rounded-lg text-xs font-black">{t("💾 저장")}</button>
                  <button onClick={() => handleSaveReport(true)} className="bg-amber-400 text-slate-900 hover:bg-amber-300 px-4 py-1.5 rounded-lg text-xs font-black">
                    {reportModalCase.qa_status === 'rejected' ? t("💾 저장 + 결재 재상신") : t("💾 저장 + 수리 완료 · 결재 상신")}
                  </button>
                </div>
              </div>
            )}

            {/* ↩️ 반려 사유 안내 (작성자용) */}
            {reportModalCase.qa_status === 'rejected' && (
              <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-2xl p-4 mb-6 text-sm print:hidden">
                <p className="font-black mb-1">{t("↩️ 품질보증그룹 반려")} — {reportModalCase.qa_reviewer || '-'} ({reportModalCase.qa_reviewed_at?.slice(0, 10) || '-'})</p>
                <p className="whitespace-pre-line">{reportModalCase.qa_comment || '-'}</p>
                <p className="text-[11px] mt-2 text-rose-600">{t("'레포트 수정'에서 고친 뒤 '저장 + 결재 재상신'을 누르면 다시 상신됩니다.")}</p>
              </div>
            )}

            {/* ✅ 품질보증그룹 결재 패널 (결재권자만) */}
            {isQaApprover && reportModalCase.qa_status !== 'none' && (
              <div className="bg-emerald-50 p-6 rounded-2xl border border-emerald-200 mb-6 space-y-4 text-sm print:hidden">
                <div className="flex items-center justify-between">
                  <h4 className="font-black text-emerald-900 text-base">{t("✅ 품질보증그룹 결재")}</h4>
                  <span className="text-xs text-emerald-800">{t("결재자")}: <b>{myDisplay || myName}</b> · {isFinalApprover ? t("최종 승인 권한") : t("검토 권한")}</span>
                </div>
                <p className="text-xs text-emerald-800">{t("레포트 아래 '연계 이력'에서 고객불만/MR 연계를 확인(필요 시 추가·해제)한 뒤 승인 또는 반려하세요.")}</p>
                <div>
                  <label className="block font-bold text-emerald-900 mb-1">{t("결재 의견 / 반려 사유")}</label>
                  <textarea rows={2} disabled={reportModalCase.qa_status === 'approved'} value={qaForm.qa_comment} onChange={e => setQaForm({ ...qaForm, qa_comment: e.target.value })} className="w-full border rounded-lg p-2 resize-y" />
                </div>
                <div className="flex justify-end gap-2">
                  {reportModalCase.qa_status === 'approved' ? (
                    isFinalApprover
                      ? <button disabled={qaSaving} onClick={() => handleQaDecision('pending')} className="bg-white border border-slate-300 hover:bg-slate-100 font-bold px-5 py-2 rounded-lg text-xs">{t("승인 취소 (재검토)")}</button>
                      : <span className="text-xs text-slate-500">{t("최종 승인 완료")}</span>
                  ) : canActOn(reportModalCase.qa_status) ? (
                    <>
                      <button disabled={qaSaving} onClick={() => handleQaDecision('rejected')} className="bg-rose-600 hover:bg-rose-700 text-white font-bold px-5 py-2 rounded-lg text-xs shadow">{t("반려")}</button>
                      {isFinalApprover
                        ? <button disabled={qaSaving} onClick={() => handleQaDecision('approved')} className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-6 py-2 rounded-lg text-xs shadow">{t("✅ 결재 승인")}</button>
                        : <button disabled={qaSaving} onClick={() => handleQaDecision('reviewed')} className="bg-sky-600 hover:bg-sky-700 text-white font-bold px-6 py-2 rounded-lg text-xs shadow">{t("☑️ 검토 완료")}</button>}
                    </>
                  ) : (
                    <span className="text-xs text-slate-500">{reportModalCase.qa_status === 'reviewed' ? t("승인 대기 — 최종 승인만 남았습니다") : t("결재할 단계가 아닙니다.")}</span>
                  )}
                </div>
              </div>
            )}

            {/* 📝 수정 이력 (누가 / 언제 / 무엇을) */}
            <details className="bg-slate-50 border border-slate-200 rounded-2xl p-4 mb-6 text-xs print:hidden">
              <summary className="font-black text-slate-700 cursor-pointer">{t("📝 수정 이력")} ({caseHistory.length})</summary>
              {caseHistory.length === 0 ? <p className="text-slate-400 mt-3">{t("기록이 없습니다.")}</p> : (
                <ul className="mt-3 space-y-2 max-h-72 overflow-y-auto">
                  {caseHistory.map(h => {
                    const diffs = changedFields(h)
                    if (h.action === 'UPDATE' && diffs.length === 0) return null
                    return (
                      <li key={h.id} className="bg-white border border-slate-200 rounded-lg p-2.5">
                        <div className="flex justify-between"><b className="text-slate-800">{whoName(h.actor)}</b><span className="font-mono text-slate-500">{fmtDT(h.at)}</span></div>
                        {h.action === 'INSERT' ? <p className="text-slate-600 mt-1">{t("신규 접수 등록")}</p> : h.action === 'DELETE' ? <p className="text-rose-600 mt-1">{t("삭제")}</p> : (
                          <ul className="mt-1 space-y-0.5">
                            {diffs.map(d => (
                              <li key={d.key} className="text-slate-600"><span className="font-bold text-slate-700">{t(d.label)}</span>: <span className="line-through text-slate-400">{String(d.from ?? '-').slice(0, 60)}</span> → <span className="text-blue-700">{String(d.to ?? '-').slice(0, 60)}</span></li>
                            ))}
                          </ul>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
            </details>

            {/* MEKICS Service Report 공식 인쇄 서식 */}
            <div id="report-sheet" className="p-8 border-2 border-slate-900 rounded-none bg-white text-slate-900 font-sans print:p-0 print:border-none">
              <div className="flex justify-between items-center border-b-2 border-slate-900 pb-4 mb-6">
                <div>
                  <img src="/MEKICS-Service-Portal/report-logo.png" onError={e => { const img = e.currentTarget; if (!img.src.endsWith('/logo.png')) img.src = '/MEKICS-Service-Portal/logo.png' }} alt="MEK Logo" className="h-8 w-auto mb-1 object-contain" />
                  <p className="text-[10px] font-bold tracking-wider text-slate-600">MEKICS Co., Ltd.</p>
                </div>
                <h2 className="text-2xl font-black tracking-wider text-slate-900">{R("Service Report", "서비스 레포트")}</h2>
              </div>

              <div className="mb-6">
                <h3 className="bg-slate-200 text-slate-900 font-bold text-xs uppercase px-3 py-1.5 border border-slate-900 border-b-0">
                  {R("Service request information", "서비스 접수 정보")}
                </h3>
                <table className="w-full text-xs border-collapse border border-slate-900">
                  <tbody>
                    <tr className="border-b border-slate-900">
                      <td className="w-28 bg-slate-100 font-bold p-2 border-r border-slate-900">{R("Serial No.", "시리얼 번호")}</td>
                      <td className="p-2 font-mono font-bold border-r border-slate-900">{editMode && !isDealer ? <input type="text" value={ef.serial_number || ''} onChange={e => setEf({ ...ef, serial_number: e.target.value.toUpperCase() })} className="w-full border border-blue-300 bg-blue-50/60 rounded px-1.5 py-1 text-xs font-mono uppercase focus:outline-none focus:ring-2 focus:ring-blue-300" /> : reportModalCase.serial_number}</td>
                      <td className="w-28 bg-slate-100 font-bold p-2 border-r border-slate-900">{R("Date", "접수일")}</td>
                      <td className="p-2 font-mono">{editMode ? <input type="date" value={ef.received_date || ''} onChange={e => setEf({ ...ef, received_date: e.target.value })} className="w-full border border-blue-300 bg-blue-50/60 rounded px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-300" /> : (caseDate(reportModalCase) || '-')}</td>
                    </tr>
                    <tr className="border-b border-slate-900">
                      <td className="bg-slate-100 font-bold p-2 border-r border-slate-900">{R("Registered by", "접수자")}</td>
                      <td className="p-2 font-bold border-r border-slate-900">{reportModalCase.created_by ? `${whoName(reportModalCase.created_by)}${sigCards[reportModalCase.created_by]?.position ? ' ' + pickPosition(sigCards[reportModalCase.created_by]?.position, lang) : ''}` : '-'}</td>
                      <td className="bg-slate-100 font-bold p-2 border-r border-slate-900">{R("Domestic / Overseas", "국내 / 해외")}</td>
                      <td className="p-2 font-bold">{editMode ? (
                        <select value={ef.region || ''} onChange={e => setEf({ ...ef, region: e.target.value })} className="w-full border border-blue-300 bg-blue-50/60 rounded px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-300">
                          <option value="">-</option>
                          <option value="domestic">{R("Domestic", "국내")}</option>
                          <option value="overseas">{R("Overseas", "해외")}</option>
                        </select>
                      ) : (regionOf(reportModalCase) === 'domestic' ? R("Domestic", "국내") : regionOf(reportModalCase) === 'overseas' ? R("Overseas", "해외") : '-')}</td>
                    </tr>
                    <tr className="border-b border-slate-900">
                      <td className="bg-slate-100 font-bold p-2 border-r border-slate-900">{R("Distributor", "대리점")}</td>
                      <td className="p-2 font-bold border-r border-slate-900">{editMode ? (
                        isDealer ? (myDealerInfo?.name || '-') : <DealerPicker dealers={dealers} value={ef.dealer_code || ''} onChange={code => setEf({ ...ef, dealer_code: code, country_code: (code && dealerCountries[code]) || ef.country_code })}
                          className="w-full border border-blue-300 bg-blue-50/60 rounded px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-300" />
                      ) : (() => { const dc = reportModalCase.dealer_code || eqBySn.get(reportModalCase.serial_number)?.dealer_code; return dc ? `${dealers[dc] || ''} (${dc})` : '-' })()}</td>
                      <td className="bg-slate-100 font-bold p-2 border-r border-slate-900">{R("Country code", "국가코드")}</td>
                      <td className="p-2 font-mono font-bold">{editMode ? (
                        <select value={ef.country_code || ''} onChange={e => setEf({ ...ef, country_code: e.target.value })} className="w-full border border-blue-300 bg-blue-50/60 rounded px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-300">
                          <option value="">-</option>
                          {ALPHA3_OPTIONS.map(c => <option key={c.a3} value={c.a3}>{c.a3} · {lang === 'ko' ? c.ko : c.en}</option>)}
                        </select>
                      ) : (reportModalCase.country_code || '-')}</td>
                    </tr>
                    <tr className="border-b border-slate-900">
                      <td className="bg-slate-100 font-bold p-2 border-r border-slate-900">{R("Name of Hospital", "병원명")}</td>
                      <td className="p-2 font-bold border-r border-slate-900">{editMode ? <div className="space-y-1">{isDealer ? <input type="text" value={ef.hospital_name} onChange={e => setEf({ ...ef, hospital_name: e.target.value })} className="w-full border border-blue-300 bg-blue-50/60 rounded px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-300" /> : <HospitalPicker value={{ id: ef.hospital_id || null, name: ef.hospital_name || '' }} dealers={dealers} countryCode={ef.country_code} allowUnknown onChange={v => setEf((p: any) => ({ ...p, hospital_id: v.id, hospital_name: v.name }))} className="w-full border border-blue-300 bg-blue-50/60 rounded px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-300" />}<input type="text" value={ef.hospital_dept || ''} placeholder={R("Department", "부서")} onChange={e => setEf({ ...ef, hospital_dept: e.target.value })} className="w-full border border-blue-300 bg-blue-50/60 rounded px-1.5 py-1 text-xs font-normal focus:outline-none focus:ring-2 focus:ring-blue-300" /></div> : `${reportModalCase.hospital_name || '-'}${reportModalCase.hospital_dept ? ` (${reportModalCase.hospital_dept})` : ''}`}</td>
                      <td className="bg-slate-100 font-bold p-2 border-r border-slate-900">{R("Contact phone", "연락처")}</td>
                      <td className="p-2 font-mono">{editMode ? <input type="text" value={ef.contact_phone} onChange={e => setEf({ ...ef, contact_phone: e.target.value })} className="w-full border border-blue-300 bg-blue-50/60 rounded px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-300" /> : (reportModalCase.contact_phone || '-')}</td>
                    </tr>
                    <tr className="border-b border-slate-900">
                      <td className="bg-slate-100 font-bold p-2 border-r border-slate-900">{R("Contact person", "담당자")}</td>
                      <td className="p-2 border-r border-slate-900">{editMode ? <input type="text" value={ef.contact_person} onChange={e => setEf({ ...ef, contact_person: e.target.value })} className="w-full border border-blue-300 bg-blue-50/60 rounded px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-300" /> : (reportModalCase.contact_person || '-')}</td>
                      <td className="bg-slate-100 font-bold p-2 border-r border-slate-900">{R("E-mail", "이메일")}</td>
                      <td className="p-2 font-mono">{editMode ? <input type="email" value={ef.email} onChange={e => setEf({ ...ef, email: e.target.value })} className="w-full border border-blue-300 bg-blue-50/60 rounded px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-300" /> : (reportModalCase.email || '-')}</td>
                    </tr>
                    <tr className="border-b border-slate-900">
                      <td className="bg-slate-100 font-bold p-2 border-r border-slate-900">{R("Product / Symptom", "제품 / 증상")}</td>
                      <td colSpan={3} className="p-2">
                        <div className="flex items-center gap-1 flex-wrap"><strong>{R("Product", "제품")}:</strong> {reportModalCase.product_model || '-'} / <strong>{R("Symptom", "증상")}:</strong> <span className="flex-1 min-w-[200px]">{editMode ? <input type="text" value={ef.symptom} onChange={e => setEf({ ...ef, symptom: e.target.value })} className="w-full border border-blue-300 bg-blue-50/60 rounded px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-300" /> : (reportModalCase.symptom || reportModalCase.issue_description)}</span></div>
                      </td>
                    </tr>
                    <tr className="border-b border-slate-900">
                      <td className="bg-slate-100 font-bold p-2 border-r border-slate-900">{R("Request details", "접수 내용")}</td>
                      <td colSpan={3} className="p-2 h-16 align-top whitespace-pre-line">
                        {editMode ? <textarea rows={4} value={ef.problem_description} onChange={e => setEf({ ...ef, problem_description: e.target.value })} className="w-full border border-blue-300 bg-blue-50/60 rounded px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-300 resize-y" /> : (reportModalCase.problem_description || '-')}
                      </td>
                    </tr>
                    {/* 요청사항: 접수 내용과 중복되어 입력 칸 제거 — 예전 건에 값이 있을 때만 표시 */}
                    {!!String(reportModalCase.customer_request || '').trim() && (
                    <tr className="border-b border-slate-900">
                      <td className="bg-slate-100 font-bold p-2 border-r border-slate-900">{R("Requests", "요청사항")}</td>
                      <td colSpan={3} className="p-2 align-top whitespace-pre-line">
                        {editMode ? <textarea rows={2} value={ef.customer_request || ''} onChange={e => setEf({ ...ef, customer_request: e.target.value })} className="w-full border border-blue-300 bg-blue-50/60 rounded px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-300 resize-y" /> : (reportModalCase.customer_request || '-')}
                      </td>
                    </tr>
                    )}
                    <tr className="border-b border-slate-900">
                      <td className="bg-slate-100 font-bold p-2 border-r border-slate-900">{R("Opinion of medical staff on patient condition", "환자 상태에 대한 의료진 의견")}</td>
                      <td colSpan={3} className="p-2 align-top whitespace-pre-line">
                        {editMode ? <textarea rows={2} value={ef.medical_opinion || ''} onChange={e => setEf({ ...ef, medical_opinion: e.target.value })} className="w-full border border-blue-300 bg-blue-50/60 rounded px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-300 resize-y" /> : (reportModalCase.medical_opinion || '-')}
                      </td>
                    </tr>
                    <tr>
                      <td className="bg-slate-100 font-bold p-2 border-r border-slate-900">{R("Remark", "비고")}</td>
                      <td colSpan={3} className="p-2">{editMode ? <input type="text" value={ef.remark} onChange={e => setEf({ ...ef, remark: e.target.value })} className="w-full border border-blue-300 bg-blue-50/60 rounded px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-300" /> : (reportModalCase.remark || '-')}</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className="report-grow">
                <h3 className="bg-slate-200 text-slate-900 font-bold text-xs uppercase px-3 py-1.5 border border-slate-900 border-b-0">
                  {R("Service processing information", "서비스 처리 정보")}
                </h3>
                <table className="w-full text-xs border-collapse border border-slate-900">
                  <tbody>
                    <tr className="border-b border-slate-900">
                      <td className="w-28 bg-slate-100 font-bold p-2 border-r border-slate-900">{R("Reviewer", "검토자")}</td>
                      <td className="p-2 font-bold border-r border-slate-900">{editMode ? <input type="text" value={ef.reviewer} onChange={e => setEf({ ...ef, reviewer: e.target.value })} className="w-full border border-blue-300 bg-blue-50/60 rounded px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-300" /> : (reportModalCase.reviewer || '-')}</td>
                      <td className="w-28 bg-slate-100 font-bold p-2 border-r border-slate-900">{R("Quotation date", "견적일")}</td>
                      <td className="p-2 font-mono">{editMode ? <input type="date" value={ef.quote_date || ''} onChange={e => setEf({ ...ef, quote_date: e.target.value })} className="w-full border border-blue-300 bg-blue-50/60 rounded px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-300" /> : (reportModalCase.quote_date || caseDate(reportModalCase) || '-')}</td>
                    </tr>
                    <tr className="border-b border-slate-900">
                      <td className="bg-slate-100 font-bold p-2 border-r border-slate-900">{R("Classification", "구분")}</td>
                      <td colSpan={3} className="p-2">
                        <div className="flex gap-6 items-center">
                          <label className="flex items-center gap-1">
                            <input type="checkbox" checked={editMode ? ef.classification === 'warranty out' : (reportModalCase.classification !== 'warranty in' && reportModalCase.classification !== 'ETC')} readOnly={!editMode} onChange={() => editMode && setEf({ ...ef, classification: 'warranty out' })} />
                            <span>{R("warranty out", "유상 (Warranty Out)")}</span>
                          </label>
                          <label className="flex items-center gap-1">
                            <input type="checkbox" checked={(editMode ? ef.classification : reportModalCase.classification) === 'warranty in'} readOnly={!editMode} onChange={() => editMode && setEf({ ...ef, classification: 'warranty in' })} />
                            <span>{R("warranty in", "무상 (Warranty In)")}</span>
                          </label>
                          <label className="flex items-center gap-1">
                            <input type="checkbox" checked={(editMode ? ef.classification : reportModalCase.classification) === 'ETC'} readOnly={!editMode} onChange={() => editMode && setEf({ ...ef, classification: 'ETC' })} />
                            <span>{R("ETC", "기타")}</span>
                          </label>
                        </div>
                      </td>
                    </tr>
                    <tr className="border-b border-slate-900">
                      <td className="bg-slate-100 font-bold p-2 border-r border-slate-900">{R("MSM Code", "MSM 코드")}</td>
                      <td colSpan={3} className="p-2 font-mono font-bold text-blue-900">
                        {editMode ? (
                          <div className="flex flex-wrap gap-2 items-center font-sans">
                            <span>{t("대표증상원인:")}</span>
                            <select value={ef.cause_code} onChange={e => setEf({ ...ef, cause_code: e.target.value })} className="border border-blue-300 bg-blue-50/60 rounded px-1.5 py-1 text-xs">
                              {CAUSE_CLASSIFICATIONS.map(c => <option key={c.code} value={c.code}>[{c.code}] {t(c.label)}</option>)}
                            </select>
                            <span>{t("대표처리구분 (ASCODE)")}:</span>
                            <select value={ef.action_code} onChange={e => setEf({ ...ef, action_code: e.target.value })} className="border border-blue-300 bg-blue-50/60 rounded px-1.5 py-1 text-xs">
                              {ACTION_CLASSIFICATIONS.map(a => <option key={a.code} value={a.code}>[{a.code}] {t(a.label)}</option>)}
                            </select>
                          </div>
                        ) : <>
                        {t("대표증상원인:")}{' '}{t(CAUSE_CLASSIFICATIONS.find(x => x.code === reportModalCase.cause_code)?.label || reportModalCase.cause_code || "미분류")} [{reportModalCase.cause_code || 'X'}{t("] | 대표처리구분:")}{' '}{t(ACTION_CLASSIFICATIONS.find(x => x.code === reportModalCase.action_code)?.label || reportModalCase.action_code || "미결정")} [{reportModalCase.action_code || 'PC00'}]
                        </>}
                      </td>
                    </tr>
                    <tr className="border-b border-slate-900">
                      <td className="bg-slate-100 font-bold p-2 border-r border-slate-900">{R("Cause analysis", "원인 분석")}</td>
                      <td colSpan={3} className="p-2 font-medium whitespace-pre-line">
                        {editMode ? <textarea rows={3} value={ef.cause_analysis} onChange={e => setEf({ ...ef, cause_analysis: e.target.value })} className="w-full border border-blue-300 bg-blue-50/60 rounded px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-300 resize-y" /> : (reportModalCase.cause_analysis || '-')}
                      </td>
                    </tr>
                    <tr className="report-fill border-b border-slate-900">
                      <td className="bg-slate-100 font-bold p-2 border-r border-slate-900">{R("Repair result", "수리 결과")}</td>
                      <td colSpan={3} className="p-2 h-44 align-top whitespace-pre-line leading-relaxed">
                        {editMode ? <textarea rows={9} value={ef.repair_info} onChange={e => setEf({ ...ef, repair_info: e.target.value })} className="w-full border border-blue-300 bg-blue-50/60 rounded px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-300 resize-y" /> : (reportModalCase.repair_info || '-')}
                      </td>
                    </tr>
                    <tr className="border-b border-slate-900">
                      <td className="bg-slate-100 font-bold p-2 border-r border-slate-900">{R("Processing date", "처리일")}</td>
                      <td colSpan={3} className="p-2 font-mono">{editMode ? <input type="date" value={ef.processing_date} onChange={e => setEf({ ...ef, processing_date: e.target.value })} className="w-full border border-blue-300 bg-blue-50/60 rounded px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-300" /> : (reportModalCase.processing_date || '-')}</td>
                    </tr>
                    <tr>
                      <td className="bg-slate-100 font-bold p-2 border-r border-slate-900">{R("Repair cost", "수리비")}</td>
                      <td className="p-2 font-mono font-bold border-r border-slate-900">{editMode ? <input type="number" value={ef.repair_cost} onChange={e => setEf({ ...ef, repair_cost: e.target.value })} className="w-full border border-blue-300 bg-blue-50/60 rounded px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-300" /> : (`₩${Number(reportModalCase.repair_cost || 0).toLocaleString()}`)}</td>
                      <td className="bg-slate-100 font-bold p-2 border-r border-slate-900">{R("Inspector", "최종검수자")}</td>
                      <td className="p-2 font-bold">{editMode ? <input type="text" value={ef.inspector} onChange={e => setEf({ ...ef, inspector: e.target.value })} className="w-full border border-blue-300 bg-blue-50/60 rounded px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-300" /> : (reportModalCase.inspector || '-')}</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* 📷 사진 / 동영상 */}
              {((reportModalCase.file_urls || []).length > 0 || editMode) && (
                <div className="mt-6">
                  <h3 className="bg-slate-200 text-slate-900 font-bold text-xs uppercase px-3 py-1.5 border border-slate-900 border-b-0 flex items-center">
                    {R("Photos / videos", "사진 / 동영상")} <span className="ml-1 normal-case font-normal">({(reportModalCase.file_urls || []).length})</span>
                    {editMode && reportModalCase.qa_status !== 'approved' && (
                      <label className={`ml-auto normal-case cursor-pointer bg-blue-600 hover:bg-blue-700 text-white rounded px-2.5 py-1 text-[11px] font-bold print:hidden ${mediaBusy ? 'opacity-50 pointer-events-none' : ''}`}>
                        {mediaBusy ? t("업로드 중...") : t("+ 사진/동영상 추가")}
                        <input type="file" multiple accept="image/*,video/*" className="hidden" onChange={e => { const f = Array.from(e.target.files || []) as File[]; e.target.value = ''; addCaseMedia(f) }} />
                      </label>
                    )}
                    {editMode && reportModalCase.qa_status !== 'approved' && (
                      <button onClick={addCaseLinkUrl} className="ml-2 normal-case bg-slate-700 hover:bg-slate-800 text-white rounded px-2.5 py-1 text-[11px] font-bold print:hidden">{t("🔗 링크 추가")}</button>
                    )}
                  </h3>
                  <div className="border border-slate-900 p-2 grid grid-cols-2 md:grid-cols-4 gap-2">
                    {(reportModalCase.file_urls || []).length === 0 && <p className="col-span-full text-xs text-slate-400 p-2">{t("첨부된 사진/동영상이 없습니다.")}</p>}
                    {(reportModalCase.file_urls || []).map((u: string, i: number) => (
                      <div key={u} className={`relative group border border-slate-200 rounded overflow-hidden bg-slate-50 ${!isStorageUrl(u) ? 'col-span-2' : isVideoUrl(u) ? 'print:hidden' : ''}`}>
                        {!isStorageUrl(u) ? (
                          <div className="h-full flex flex-col">
                            {isDriveUrl(u) && drivePreviewUrl(u) && <iframe src={drivePreviewUrl(u)!} title="drive" allow="autoplay" className="w-full h-36 bg-black print:hidden" />}
                            <a href={u} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 px-2 py-1.5 text-[11px] text-blue-700 hover:underline break-all">
                              <span>{isDriveUrl(u) ? '📁 Google Drive' : '🔗'}</span><span className="truncate print:whitespace-normal">{u}</span>
                            </a>
                          </div>
                        ) : <CaseMedia url={u} index={i} />}
                        {editMode && reportModalCase.qa_status !== 'approved' && (
                          <button onClick={() => removeCaseMedia(u)} className="absolute top-1 right-1 bg-white/90 hover:bg-rose-600 hover:text-white text-rose-600 rounded px-1.5 text-xs font-bold print:hidden" title={t("삭제")}>✕</button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 🔒 내부 정보 (MEK 검토 / 연계 이력 / QA 의견): 화면에만 표시, 인쇄물에는 나오지 않음 */}
              <div className="mt-6 print:hidden">
                <h3 className="bg-slate-200 text-slate-900 font-bold text-xs uppercase px-3 py-1.5 border border-slate-900 border-b-0 flex justify-between">
                  <span>{R("MEK review / Linked records (internal)", "MEK 검토 / 연계 이력 (내부)")}</span>
                  <span className="normal-case font-normal text-[10px] text-slate-500">{R("Not printed", "인쇄되지 않음")}</span>
                </h3>
                <table className="w-full text-xs border-collapse border border-slate-900">
                  <tbody>
                    {!isDealer && (() => {
                      const from = editMode ? (ef.quote_date || ef.received_date) : (reportModalCase.quote_date || caseDate(reportModalCase))
                      const to = editMode ? ef.processing_date : (reportModalCase.status === 'Closed' ? reportModalCase.processing_date : '')
                      const d = repairDays(from, to)
                      return (
                    <tr className="border-b border-slate-900">
                      <td className="w-28 bg-slate-100 font-bold p-2 border-r border-slate-900">{R("Repair days", "수리 기간")}</td>
                      <td colSpan={3} className="p-2">
                        {d !== '' ? <><b className="font-mono">{d}{R(" day(s)", "일")}</b> <span className="text-slate-500">({R("quote", "견적일")} {from} → {R("processed", "처리일")} {to})</span></>
                          : <span className="text-slate-400">{R("Calculated when the case is closed (processing date − quote date)", "처리완료 시 자동 계산 (처리일 − 견적일)")}</span>}
                      </td>
                    </tr>
                      ) })()}
                    {!isDealer && (
                    <tr className="border-b border-slate-900">
                      <td className={`w-28 font-bold p-2 border-r border-slate-900 ${(editMode ? ef.mek_category : catOf(reportModalCase)) === 'vigilance' ? 'bg-red-50 text-red-800' : 'bg-slate-100'}`}>{R("MEK review", "MEK 검토 구분")}</td>
                      <td colSpan={3} className="p-2">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1">
                          {MEK_CATEGORIES.map(c => {
                            const on = (editMode ? ef.mek_category : catOf(reportModalCase)) === c.k
                            return (
                              <label key={c.k} className={`flex items-center gap-1 ${editMode ? 'cursor-pointer' : ''} ${on && c.k === 'vigilance' ? 'text-red-700 font-bold' : on ? 'font-bold' : ''}`}>
                                <input type="radio" name="ef_mek_category" checked={on} readOnly={!editMode} onChange={() => editMode && setEf({ ...ef, mek_category: c.k })} />
                                <span>{lang === 'ko' ? c.ko : c.en}</span>
                              </label>
                            )
                          })}
                        </div>
                        {['vigilance', 'complaint'].includes(editMode ? ef.mek_category : catOf(reportModalCase)) && (
                          <p className="text-[11px] font-bold text-rose-700 mt-1">⚠️ {lang === 'ko' ? QM_NOTICE_KO : QM_NOTICE_EN}</p>
                        )}
                      </td>
                    </tr>
                    )}
                    {!isDealer && (
                    <tr className="border-b border-slate-900">
                      <td className="bg-slate-100 font-bold p-2 border-r border-slate-900">{R("Document No.", "문서번호")}</td>
                      <td colSpan={3} className="p-2 font-mono">{editMode ? <input type="text" value={ef.mek_doc_no || ''} onChange={e => setEf({ ...ef, mek_doc_no: e.target.value })} className="w-full border border-blue-300 bg-blue-50/60 rounded px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-300" /> : (reportModalCase.mek_doc_no || '-')}</td>
                    </tr>
                    )}
                    {!isDealer && (
                    <tr className="border-b border-slate-900">
                      <td className={`font-bold p-2 border-r border-slate-900 align-top ${['vigilance', 'complaint'].includes(catOf(reportModalCase)) && !reportModalCase.patient_harm ? 'bg-amber-50 text-amber-800' : 'bg-slate-100'}`}>{R("QA assessment", "품질보증 판단")}</td>
                      <td colSpan={3} className="p-2">
                        {isQaApprover && !editMode && reportModalCase.qa_status !== 'approved' ? (
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                              <span className="flex items-center gap-2"><strong>{R("Patient harm", "환자 위해 여부")}</strong>
                                {HARM_OPTS.map(o => (
                                  <label key={o.k} className="flex items-center gap-1 cursor-pointer"><input type="radio" name="risk_harm" checked={riskForm.patient_harm === o.k} onChange={() => setRiskForm({ ...riskForm, patient_harm: o.k })} />{lang === 'ko' ? o.ko : o.en}</label>
                                ))}
                              </span>
                              <span className="flex items-center gap-2"><strong>{R("Side-effect report", "부작용 보고")}</strong>
                                {REPORT_OPTS.map(o => (
                                  <label key={o.k} className="flex items-center gap-1 cursor-pointer"><input type="radio" name="risk_report" checked={riskForm.reportable === o.k} onChange={() => setRiskForm({ ...riskForm, reportable: o.k })} />{lang === 'ko' ? o.ko : o.en}</label>
                                ))}
                              </span>
                            </div>
                            <textarea rows={2} value={riskForm.risk_basis} onChange={e => setRiskForm({ ...riskForm, risk_basis: e.target.value })}
                              placeholder={R("Basis, e.g. medical staff confirmed no patient effect; alarm stopped use, output to patient unaffected", "판단 근거 (예: 의료진 의견상 환자 영향 없음. 알람 발생으로 사용 중단되어 환자 출력에는 이상 없음)")}
                              className="w-full border border-slate-300 rounded px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-300 resize-y" />
                            <div className="flex items-center justify-between">
                              <span className="text-[10px] text-slate-500">{reportModalCase.risk_at ? `${whoName(reportModalCase.risk_by)} · ${String(reportModalCase.risk_at).slice(0, 10)}` : R("Not assessed yet", "아직 판단 기록 없음")}</span>
                              <button type="button" disabled={qaSaving || !riskDirty} onClick={handleSaveRisk} className="px-3 py-1 rounded bg-slate-800 text-white text-[11px] font-bold hover:bg-slate-900 disabled:opacity-40">{t("판단 저장")}</button>
                            </div>
                          </div>
                        ) : reportModalCase.patient_harm || reportModalCase.reportable ? (
                          <div className="space-y-0.5">
                            <div><strong>{R("Patient harm", "환자 위해 여부")}:</strong> {harmLabel(reportModalCase.patient_harm, lang) || '-'} &nbsp;/&nbsp; <strong>{R("Side-effect report", "부작용 보고")}:</strong> {reportLabel(reportModalCase.reportable, lang) || '-'}</div>
                            {reportModalCase.risk_basis && <div className="whitespace-pre-line text-slate-700">{reportModalCase.risk_basis}</div>}
                            <div className="text-[10px] text-slate-500">{whoName(reportModalCase.risk_by)} · {String(reportModalCase.risk_at || '').slice(0, 10)}</div>
                          </div>
                        ) : <span className="text-slate-400">{R("Not assessed yet (entered by QA)", "아직 판단 기록 없음 (품질보증그룹 입력)")}</span>}
                      </td>
                    </tr>
                    )}
                    <tr className="border-b border-slate-900">
                      <td className="w-28 bg-slate-100 font-bold p-2 border-r border-slate-900">{R("Linkage", "연계 구분")}</td>
                      <td colSpan={3} className="p-2">
                        <div className="flex gap-6 items-center">
                          <label className="flex items-center gap-1"><input type="checkbox" checked={!linkedDocs.some(d => caseDocIds.includes(d.id))} readOnly /><span>{R("Simple case", "단순건")}</span></label>
                          <label className="flex items-center gap-1"><input type="checkbox" checked={linkedDocs.some(d => caseDocIds.includes(d.id) && d.doc_type === 'complaint')} readOnly /><span>{R("Customer complaint", "고객불만")}</span></label>
                          <label className="flex items-center gap-1"><input type="checkbox" checked={linkedDocs.some(d => caseDocIds.includes(d.id) && d.doc_type === 'mr')} readOnly /><span>MR</span></label>
                        </div>
                      </td>
                    </tr>
                    {linkedDocs.filter(d => caseDocIds.includes(d.id)).map(d => (
                      <tr key={d.id} className="border-b border-slate-900">
                        <td className="bg-slate-100 font-bold p-2 border-r border-slate-900">{d.doc_type === 'mr' ? R("MR No.", "MR 번호") : R("Complaint No.", "고객불만 접수번호")}</td>
                        <td className="p-2 font-mono font-bold border-r border-slate-900 w-40">
                          <button onClick={() => openDoc(d)} className="text-blue-700 hover:underline print:text-slate-900 print:no-underline">{d.doc_no}</button>
                        </td>
                        <td colSpan={2} className="p-2">
                          <span className="font-bold">{d.title}</span>
                          {d.status && <span className="ml-2 text-[10px] border border-slate-300 rounded px-1.5 py-0.5">{t(d.status)}</span>}
                          {d.files?.length > 0 && <button onClick={() => openDoc(d)} className="ml-2 text-[10px] text-blue-600 hover:underline print:hidden">📎 {d.files.length}{t("개 첨부 보기")}</button>}
                        </td>
                      </tr>
                    ))}
                    {/* 연계 이력이 문서 등록 전 방식(번호만 입력)인 경우 */}
                    {caseDocIds.length === 0 && (reportModalCase.complaint_ref || reportModalCase.mr_ref) && (
                      <tr className="border-b border-slate-900">
                        <td className="bg-slate-100 font-bold p-2 border-r border-slate-900">{R("Ref. No.", "참조 번호")}</td>
                        <td colSpan={3} className="p-2 font-mono">{[reportModalCase.complaint_ref, reportModalCase.mr_ref].filter(Boolean).join(' / ')}</td>
                      </tr>
                    )}
                    {!isDealer && <tr>
                      <td className="bg-slate-100 font-bold p-2 border-r border-slate-900">{R("QA comment", "QA 의견")}</td>
                      <td colSpan={3} className="p-2 whitespace-pre-line">{reportModalCase.qa_comment || '-'}</td>
                    </tr>}
                  </tbody>
                </table>
              </div>

              {/* 🔗 연계 추가/해제 (편집 중이거나 결재권자, 승인 전) */}
              {!isDealer && (editMode || isQaApprover) && reportModalCase.qa_status !== 'approved' && (
                <div className="mt-3 print:hidden">
                  <LinkPicker docs={linkedDocs} linkedIds={caseDocIds} onAdd={addCaseLink} onRemove={removeCaseLink}
                    onCreate={() => setDocEditor({ target: 'case' })} onOpen={openDoc} />
                </div>
              )}

              {/* 결재란: 작성 / 검토 / 품질보증 승인 — 2026-12-10 레포트에서 숨김 (다시 보이려면 SHOW_REPORT_SIGN = true) */}
              {SHOW_REPORT_SIGN && <div className="report-sign flex justify-end mt-6">
                <table className="text-[11px] border-collapse border border-slate-900 text-center">
                  <tbody>
                    <tr className="bg-slate-100 font-bold">
                      <td className="border border-slate-900 px-6 py-1">{R("Prepared", "작성")}</td>
                      <td className="border border-slate-900 px-6 py-1">{R("Reviewed", "검토")}</td>
                      <td className="border border-slate-900 px-6 py-1">{R("Approved", "승인")}</td>
                    </tr>
                    <tr className="h-16">
                      <td className="border border-slate-900 px-2 w-32">{reportModalCase.qa_status !== 'none' ? renderSignBox(reportModalCase.qa_submitted_by || reportModalCase.created_by, reportModalCase.inspector) : null}</td>
                      <td className="border border-slate-900 px-2 w-32">{reportModalCase.qa_checked_by ? renderSignBox(reportModalCase.qa_checked_by, reportModalCase.qa_checker) : null}</td>
                      <td className="border border-slate-900 px-2 w-32">{reportModalCase.qa_status === 'approved' ? renderSignBox(reportModalCase.qa_reviewed_by, reportModalCase.qa_reviewer) : reportModalCase.qa_status === 'rejected' ? <span className="font-bold text-rose-700">{R('Rejected', '반려')}</span> : null}</td>
                    </tr>
                    <tr className="font-mono text-slate-600">
                      <td className="border border-slate-900 px-3 py-0.5">{reportModalCase.qa_submitted_at?.slice(0, 10) || '-'}</td>
                      <td className="border border-slate-900 px-3 py-0.5">{reportModalCase.qa_checked_at?.slice(0, 10) || '-'}</td>
                      <td className="border border-slate-900 px-3 py-0.5">{reportModalCase.qa_status === 'approved' ? reportModalCase.qa_reviewed_at?.slice(0, 10) : '-'}</td>
                    </tr>
                  </tbody>
                </table>
              </div>}

              {/* 🏢 하단: 회사 정보 + 양식 번호 (인쇄 시 페이지 맨 아래에 붙음) */}
              <div className="report-foot mt-6">
                <div className="text-[10px] text-slate-600 leading-relaxed pt-2 border-t border-slate-300">
                  <span className="font-bold text-slate-800">{COMPANY_INFO[lang].name}</span>
                  <span className="mx-1.5 text-slate-300">|</span>{COMPANY_INFO[lang].addr}
                  <br />
                  Tel. {COMPANY_INFO[lang].tel}
                  <span className="mx-1.5 text-slate-300">|</span>Fax. {COMPANY_INFO[lang].fax}
                  <span className="mx-1.5 text-slate-300">|</span>{COMPANY_INFO[lang].web}
                </div>
                <div className="flex justify-between items-center text-[10px] text-slate-500 font-mono mt-2 pt-2 border-t border-slate-300">
                  <span>{REPORT_FORM_NO[lang]}</span>
                  <span>1/1</span>
                  <span className="font-bold text-slate-800">MEKICS Co., Ltd.</span>
                </div>
              </div>
            </div>

            {/* 💬 건별 댓글 */}
            <CommentThread targetType="case" targetId={reportModalCase.id} myUserId={session?.user?.id} isAdmin={myRole === 'hq_admin'} className="mt-6" onChanged={loadServiceData} />
          </div>
        </div>
      )}

      {/* 📎 고객불만 / MR 보기 · 등록 */}
      {docViewer && (
        <DocViewerModal doc={docViewer} onClose={() => setDocViewer(null)}
          onEdit={() => { setDocEditor({ initial: docViewer, target: 'none' }); setDocViewer(null) }}
          onOpenCase={openCaseById} myUserId={session?.user?.id} isAdmin={myRole === 'hq_admin'} onCommentsChanged={loadServiceData}
          onOpenMr={() => { setMrDoc(docViewer); setDocViewer(null) }}
          onDeleted={() => { setDocViewer(null); loadServiceData() }}
          extra={docViewer.doc_type === 'mr' ? <RelatedComplaints mrId={docViewer.id} complaints={complaintDocs} dealers={dealers} onOpen={c => { setDocViewer(null); setComplaintViewer(c) }} /> : null} />
      )}
      {complaintViewer && (
        <ComplaintViewerModal doc={complaintViewer} isDealer={isDealer} dealers={dealers} myName={myName} myUserId={session?.user?.id} isAdmin={myRole === 'hq_admin'} isQaApprover={myRole === 'hq_qa' || myRole === 'hq_admin'}
          mrDocs={mrDocs} onClose={() => setComplaintViewer(null)}
          onEdit={() => { setComplaintEditor({ initial: complaintViewer }); setComplaintViewer(null) }}
          onChanged={d => { if (d) setComplaintViewer(d); loadServiceData() }}
          onOpenMr={m => { setComplaintViewer(null); setMrDoc(m) }}
          onCreateMr={isDealer ? undefined : c => { if (confirm(t("품질회의에서 MR 로 결정된 건입니까? 이 고객불만 내용으로 MR 을 작성하고 연결합니다."))) createMrFromComplaint(c) }}
          onOpenCase={isDealer ? undefined : openCaseById}
          onDeleted={() => { setComplaintViewer(null); loadServiceData() }} />
      )}
      {complaintEditor && (
        <ComplaintEditorModal initial={complaintEditor.initial} isDealer={isDealer} dealers={dealers} dealerCountries={dealerCountries}
          myDealerCode={myDealerInfo?.code || null} myName={myName} onClose={() => setComplaintEditor(null)}
          onSaved={async d => { setComplaintEditor(null); await loadServiceData(); setActiveTab('complaints'); setComplaintViewer(d) }} />
      )}
      {installEditor && (
        <InstallEditorModal initial={installEditor.initial} defaultSn={installEditor.sn} dealers={dealers} myName={myName}
          isAdmin={myRole === 'hq_admin'} isDealer={isDealer} myUserId={session?.user?.id} userNames={userNames}
          onClose={() => setInstallEditor(null)}
          onSaved={() => { const sn = installEditor.initial?.serial_number || installEditor.sn; setInstallEditor(null); setInstallReload(k => k + 1); if (sn && searchResult) handleSearch(undefined, sn) }} />
      )}
      {mrDoc && (
        <MrFormModal doc={mrDoc} canApprove={isFinalApprover} me={{ name: myName, department: myDept }} canAssignNo={canAssignMrNo} nextNo={nextMrNo()} userNames={portalUserNames} myUserId={session?.user?.id} isAdmin={myRole === 'hq_admin'} onCommentsChanged={loadServiceData}
          onClose={() => { setMrDoc(null); loadServiceData() }}
          onSaved={() => loadServiceData()} />
      )}
      {docEditor && (
        <DocEditorModal initial={docEditor.initial} onClose={() => setDocEditor(null)} canAssignNo={canAssignMrNo} userNames={portalUserNames} myName={myName}
          onSaved={async d => {
            const target = docEditor.target
            setDocEditor(null)
            await loadServiceData()
            if (target === 'case' && reportModalCase && !caseDocIds.includes(d.id)) await addCaseLink(d.id)
            else if (target === 'new') setNewLinkIds(ids => ids.includes(d.id) ? ids : [...ids, d.id])
            else openDoc(d)
          }} />
      )}

      {/* 중복 리포트 모달 */}
      {uploadReport.show && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fade-in">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-8 shadow-2xl border border-slate-200">
            <h3 className="text-2xl font-black text-slate-800 mb-6 flex items-center gap-3">{t("📊 데이터 업로드 처리 결과")}</h3>
            <div className="grid grid-cols-3 gap-4 mb-6">
              <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 text-center"><p className="text-slate-500 text-xs font-bold mb-1">{t("총 스캔 데이터")}</p><p className="text-2xl font-black text-slate-800">{uploadReport.total}<span className="text-sm font-medium ml-1">{t("건")}</span></p></div>
              <div className="bg-emerald-50 p-4 rounded-xl border border-emerald-200 text-center"><p className="text-emerald-700 text-xs font-bold mb-1">{t("신규 반영 데이터")}</p><p className="text-2xl font-black text-emerald-600">{uploadReport.inserted}<span className="text-sm font-medium ml-1">{t("건")}</span></p></div>
              <div className="bg-rose-50 p-4 rounded-xl border border-rose-200 text-center"><p className="text-rose-700 text-xs font-bold mb-1">{t("중복 감지 건수")}</p><p className="text-2xl font-black text-rose-600">{uploadReport.duplicates.length}<span className="text-sm font-medium ml-1">{t("건")}</span></p></div>
            </div>
            {uploadReport.duplicates.length > 0 ? (
              <div className="mb-6">
                <h4 className="text-sm font-bold text-slate-700 mb-2">{uploadReport.type === '생산이력조회' ? t("⚠️ 아래 항목은 기존 데이터를 업데이트(덮어쓰기) 했습니다.") : t("⚠️ 아래 항목은 이중 합산 방지를 위해 스킵(제외) 되었습니다.")}</h4>
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 max-h-60 overflow-y-auto"><ul className="space-y-1 text-sm font-mono text-slate-600">{uploadReport.duplicates.map((dup, i) => <li key={i} className="border-b border-slate-100 pb-1 last:border-0 last:pb-0 flex items-center gap-2"><span className="text-rose-500 font-black">•</span> {dup}</li>)}</ul></div>
              </div>
            ) : (<div className="bg-blue-50 border border-blue-200 text-blue-700 p-4 rounded-xl text-center font-bold mb-6">{t("✨ 중복 없이 완벽하게 신규 등록되었습니다!")}</div>)}
            <div className="flex justify-end pt-4 border-t border-slate-100"><button onClick={() => { setUploadReport({ ...uploadReport, show: false }); loadAllData(); }} className="px-8 py-3.5 bg-slate-800 hover:bg-slate-900 text-white font-bold rounded-xl transition shadow-lg">{t("확인 및 새로고침")}</button></div>
          </div>
        </div>
      )}
    </div>
  )
}