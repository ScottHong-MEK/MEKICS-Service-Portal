'use client'

// 🏠 대리점 대시보드 (대리점 계정 첫 화면)
//  - 내 장비 현황 : 전체 / 사용 중 / 폐기, 모델별 대수, 보증 만료 임박(90일)
//  - 서비스 진행 현황 : 접수 / 처리완료, 최근 서비스 이력
//  - 고객불만 처리 현황 : 상태별 건수, 본사 답변이 달린 건
//  - 설치확인서 미제출 : 출고되었으나 설치 등록이 없는 장비
//  - 모든 데이터는 DB 권한(RLS)으로 자기 대리점 것만 내려옴

import { useMemo } from 'react'
import { useLang } from '../lib/i18n'
import { warrantyOf } from './Installations'
import { ComplaintStatusBadge, COMPLAINT_STATUSES } from './Complaints'
import type { LinkedDoc } from './LinkedDocs'

const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10) }

export function DealerHome({ dealerName, equipments, cases, complaints, onGo, onOpenSerial, onOpenCase, onOpenComplaint, onNewComplaint }: {
  dealerName: string
  equipments: any[]; cases: any[]; complaints: LinkedDoc[]
  onGo: (tab: 'myequip' | 'service' | 'complaints') => void
  onOpenSerial: (sn: string) => void
  onOpenCase: (c: any) => void
  onOpenComplaint: (d: LinkedDoc) => void
  onNewComplaint: () => void
}) {
  const { t } = useLang()
  const today = new Date().toISOString().slice(0, 10)
  const soon = addDays(new Date(), 90)

  const eq = useMemo(() => {
    const active = equipments.filter(e => !e.disposed_date)
    const byModel: Record<string, number> = {}
    for (const e of active) byModel[e.model_name || '-'] = (byModel[e.model_name || '-'] || 0) + 1
    const expiring = active
      .map(e => ({ e, w: warrantyOf(e, e.installed_date ? ({ install_date: e.installed_date } as any) : null) }))
      .filter(x => x.w && x.w.end >= today && x.w.end <= soon)
      .sort((a, b) => a.w!.end.localeCompare(b.w!.end))
    // 설치확인서 미제출: 최근 1년 출고분만 (예전 장비는 종이 설치확인서라 대부분 미등록)
    const yearAgo = addDays(new Date(), -365)
    const noInstall = active.filter(e => e.shipment_date && e.shipment_date >= yearAgo && !e.installed_date)
      .sort((a, b) => String(a.shipment_date).localeCompare(String(b.shipment_date)))
    return { active, byModel: Object.entries(byModel).sort((a, b) => b[1] - a[1]), expiring, noInstall }
  }, [equipments, today, soon])

  const svc = useMemo(() => {
    const open = cases.filter(c => c.status !== 'Closed')
    const closed = cases.filter(c => c.status === 'Closed')
    const recent = [...cases].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 6)
    return { open, closed, recent }
  }, [cases])

  const cmp = useMemo(() => {
    const count = (s: string) => complaints.filter(d => (d.status || '접수') === s).length
    const answered = complaints.filter((d: any) => d.hq_response).sort((a: any, b: any) => String(b.response_date || '').localeCompare(String(a.response_date || ''))).slice(0, 5)
    return { count, answered }
  }, [complaints])

  const card = 'bg-white p-5 rounded-2xl shadow-sm border border-slate-200'
  const stat = (label: string, value: number, cls = 'text-slate-800', onClick?: () => void) => (
    <button type="button" onClick={onClick} className={`text-left bg-slate-50 hover:bg-blue-50 border border-slate-200 rounded-xl p-3 ${onClick ? '' : 'cursor-default'}`}>
      <p className="text-xs font-bold text-slate-500">{t(label)}</p><p className={`text-2xl font-black ${cls}`}>{value}</p>
    </button>
  )

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-center gap-3">
        <div>
          <h3 className="text-xl font-black text-slate-800">{dealerName}</h3>
          <p className="text-xs text-slate-500">{t('귀사 장비와 서비스, 고객불만 처리 현황입니다.')}</p>
        </div>
        <button onClick={onNewComplaint} className="ml-auto bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold px-4 py-2 rounded-lg">{t('+ 고객불만 접수')}</button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 내 장비 현황 */}
        <div className={card}>
          <div className="flex items-center mb-3"><h4 className="font-black text-slate-800">{t('📦 내 장비 현황')}</h4>
            <button onClick={() => onGo('myequip')} className="ml-auto text-xs font-bold text-blue-600 hover:underline">{t('전체 보기')} →</button></div>
          <div className="grid grid-cols-3 gap-2 mb-3">
            {stat('사용 중', eq.active.length, 'text-emerald-700', () => onGo('myequip'))}
            {stat('설치확인서 미제출', eq.noInstall.length, eq.noInstall.length ? 'text-amber-600' : 'text-slate-800')}
            {stat('보증 만료 임박 (90일)', eq.expiring.length, eq.expiring.length ? 'text-rose-600' : 'text-slate-800')}
          </div>
          {eq.byModel.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {eq.byModel.map(([m, n]) => <span key={m} className="text-xs font-bold bg-slate-100 rounded-lg px-2.5 py-1">{m} <span className="text-blue-700">{n}</span></span>)}
            </div>
          )}
          {eq.expiring.length > 0 && (
            <div className="mt-3">
              <p className="text-xs font-bold text-slate-600 mb-1">{t('보증 만료 임박')}</p>
              <ul className="text-xs divide-y divide-slate-100 border border-slate-100 rounded-lg">
                {eq.expiring.slice(0, 5).map(({ e, w }) => (
                  <li key={e.serial_number} className="flex items-center gap-2 px-2.5 py-1.5">
                    <button onClick={() => onOpenSerial(e.serial_number)} className="font-mono font-bold text-blue-700 hover:underline">{e.serial_number}</button>
                    <span className="text-slate-500">{e.model_name}</span><span className="ml-auto font-mono text-rose-600">~{w!.end}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* 서비스 진행 현황 */}
        <div className={card}>
          <div className="flex items-center mb-3"><h4 className="font-black text-slate-800">{t('🛠️ 서비스 진행 현황')}</h4>
            <button onClick={() => onGo('service')} className="ml-auto text-xs font-bold text-blue-600 hover:underline">{t('전체 보기')} →</button></div>
          <div className="grid grid-cols-3 gap-2 mb-3">
            {stat('전체', cases.length, 'text-slate-800', () => onGo('service'))}
            {stat('접수 (처리 중)', svc.open.length, svc.open.length ? 'text-amber-600' : 'text-slate-800', () => onGo('service'))}
            {stat('처리완료', svc.closed.length, 'text-emerald-700', () => onGo('service'))}
          </div>
          {svc.recent.length === 0 ? <p className="text-xs text-slate-400">{t('서비스 이력이 없습니다.')}</p> : (
            <ul className="text-xs divide-y divide-slate-100 border border-slate-100 rounded-lg">
              {svc.recent.map(c => (
                <li key={c.id} className="flex items-center gap-2 px-2.5 py-1.5">
                  <button onClick={() => onOpenCase(c)} className="font-mono font-bold text-blue-700 hover:underline">{c.case_number}</button>
                  <span className="font-mono text-slate-500">{c.serial_number}</span>
                  <span className="truncate flex-1 text-slate-600">{c.symptom || c.issue_description || ''}</span>
                  <span className={`font-bold rounded px-1.5 ${c.status === 'Closed' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>{c.status === 'Closed' ? t('처리완료') : t('접수')}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* 고객불만 처리 현황 */}
        <div className={card}>
          <div className="flex items-center mb-3"><h4 className="font-black text-slate-800">{t('📣 고객불만 처리 현황')}</h4>
            <button onClick={() => onGo('complaints')} className="ml-auto text-xs font-bold text-blue-600 hover:underline">{t('전체 보기')} →</button></div>
          <div className="grid grid-cols-5 gap-2 mb-3">
            {COMPLAINT_STATUSES.map(s => (
              <button key={s} type="button" onClick={() => onGo('complaints')} className="text-left bg-slate-50 hover:bg-blue-50 border border-slate-200 rounded-xl p-2">
                <p className="text-[11px] font-bold text-slate-500">{t(s)}</p><p className="text-xl font-black">{cmp.count(s)}</p>
              </button>
            ))}
          </div>
          <p className="text-xs font-bold text-slate-600 mb-1">{t('최근 본사 답변')}</p>
          {cmp.answered.length === 0 ? <p className="text-xs text-slate-400">{t('아직 답변이 등록된 고객불만이 없습니다.')}</p> : (
            <ul className="text-xs divide-y divide-slate-100 border border-slate-100 rounded-lg">
              {cmp.answered.map((d: any) => (
                <li key={d.id} className="flex items-center gap-2 px-2.5 py-1.5">
                  <ComplaintStatusBadge status={d.status} />
                  <button onClick={() => onOpenComplaint(d)} className="font-mono font-bold text-blue-700 hover:underline">{d.doc_no}</button>
                  <span className="truncate flex-1">{d.title}</span>
                  <span className="font-mono text-slate-400">{d.response_date || ''}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* 설치확인서 미제출 */}
        <div className={card}>
          <div className="flex items-center mb-1"><h4 className="font-black text-slate-800">{t('🧾 설치확인서 미제출')}</h4>
            <span className="ml-2 text-xs font-bold bg-amber-50 text-amber-700 rounded px-2 py-0.5">{eq.noInstall.length}{t('대')}</span></div>
          <p className="text-[11px] text-slate-500 mb-2">{t('최근 1년 안에 출고되었지만 설치 등록이 없는 장비입니다. 시리얼을 눌러 설치 정보를 등록해 주세요. 미등록 장비는 보증 기간이 출고일 기준으로 계산됩니다.')}</p>
          {eq.noInstall.length === 0 ? <p className="text-xs text-emerald-600 font-bold">{t('미제출 장비가 없습니다.')}</p> : (
            <div className="max-h-64 overflow-y-auto border border-slate-100 rounded-lg">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 sticky top-0"><tr><th className="p-2 text-left">{t('시리얼 번호')}</th><th className="p-2 text-left">{t('모델')}</th><th className="p-2 text-left">{t('출고일')}</th></tr></thead>
                <tbody>
                  {eq.noInstall.map(e => (
                    <tr key={e.serial_number} className="border-t border-slate-100">
                      <td className="p-2"><button onClick={() => onOpenSerial(e.serial_number)} className="font-mono font-bold text-blue-700 hover:underline">{e.serial_number}</button></td>
                      <td className="p-2">{e.model_name}</td><td className="p-2 font-mono">{e.shipment_date}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
