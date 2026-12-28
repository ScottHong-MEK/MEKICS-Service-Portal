'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useLang } from '@/app/lib/i18n';
import { supabase } from '@/app/lib/supabase';
import { fetchAll } from '@/app/lib/fetchAll';
import { DealerPicker } from '@/app/components/Dealers';
import { MenuAccess, type MenuPick } from '@/app/components/MenuAccess';
import { toAlpha3 } from '@/app/lib/countries';
import { downloadBackup } from '@/app/lib/backup';
import {
  getUserList,
  createUserAccount,
  updateTeamMemberPassword,
  updateTeamMemberName,
  updateUserRole,
  setUserDisabled,
  ROLE_LABELS,
  type ManagedUser,
  type Role,
} from '@/app/actions';

const ROLES = Object.keys(ROLE_LABELS) as Role[];
const isDealerRole = (r: string | null) => !!r && r.startsWith('dealer_');
// 결재 권한: 검토(팀원) → 레포트 '검토' 칸 서명 / 최종 승인(그룹장·팀장) → '승인' 칸 서명
const LEVELS = [
  { v: 'none', label: '결재 권한 없음' },
  { v: 'review', label: '검토 (팀원)' },
  { v: 'final', label: '최종 승인 (그룹장/팀장)' },
] as const;
type Level = 'none' | 'review' | 'final';

export default function AdminClient() {
  const { t } = useLang();
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [dealers, setDealers] = useState<{ code: string; name: string; handled_models?: string[] | null }[]>([]);
  const dealerMap: Record<string, string> = Object.fromEntries(dealers.filter(d => d.code !== 'HQ').map(d => [d.code, d.name]));
  const hasModels = (code: string) => (dealers.find(d => d.code === code)?.handled_models || []).length > 0;
  const [listError, setListError] = useState('');
  const [listLoading, setListLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [showDisabled, setShowDisabled] = useState(false);

  // 💾 백업
  const [backupStep, setBackupStep] = useState('');
  const runBackup = async () => {
    setBackupStep('…');
    try {
      const r = await downloadBackup(setBackupStep);
      const base = `${t("백업 파일을 내려받았습니다.")}\n${t("데이터")} ${r.rows.toLocaleString()} / ${t("첨부파일")} ${r.files}`;
      alert(r.failed ? `${base}\n\n⚠️ ${t("받지 못한 첨부파일")}: ${r.failed}` : base);
    } catch (e) {
      alert(`${t("백업 실패 (파일이 만들어지지 않았습니다)")}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBackupStep('');
    }
  };

  // 신규 계정 폼
  const [form, setForm] = useState({ email: '', password: '', full_name: '', role: 'hq_engineer' as Role, dealer_code: '' });
  const [createMsg, setCreateMsg] = useState('');

  // 권한 편집 중인 행
  const [editing, setEditing] = useState<{ id: string; role: Role; dealer_code: string; position: string; approval_level: Level } | null>(null);
  // 직책 / 결재 권한 (profiles 테이블에서 직접 조회 — 관리자 권한)
  const [extra, setExtra] = useState<Record<string, { position: string | null; approval_level: Level }>>({});

  const [menuAccess, setMenuAccess] = useState<Record<string, MenuPick>>({});

  const loadUsers = async () => {
    setListLoading(true);
    setListError('');
    const res = await getUserList();
    if (res.success) setUsers(res.users);
    else setListError(res.message);
    const { data: profs } = await supabase.from('profiles').select('user_id, position, approval_level, menu_hidden, menu_granted');
    if (profs) setMenuAccess(Object.fromEntries(profs.map((p: any) => [p.user_id, { hidden: p.menu_hidden || [], granted: p.menu_granted || [] }])));
    if (profs) setExtra(Object.fromEntries(profs.map((p: any) => [p.user_id, { position: p.position, approval_level: p.approval_level || 'none' }])));
    setListLoading(false);
  };

  const loadDealers = async () => {
    // 1,000건 제한 → 끝까지 가져옴 (해외 대리점 누락 방지)
    const data = await fetchAll<any>((f, to) => supabase.from('dealers').select('code, name, handled_models').order('name').range(f, to));
    setDealers(data || []);
  };

  useEffect(() => { loadUsers(); loadDealers(); }, []);

  // 🌐 기존 서비스 건 국가코드 채우기 (국가코드가 빈 건만)
  //  - 처리 대리점(없으면 장비 출고처)의 국가 → 3자리 코드
  //  - 대리점 정보가 없는 건은 MSM에서 넘어온 국내 건이므로 KOR
  //  - 관리자 계정으로 저장 → 수정 이력(누가/언제)에 남음
  const [fillBusy, setFillBusy] = useState(false);
  const fillCountryCodes = async () => {
    setFillBusy(true);
    try {
      const cases = await fetchAll<any>((f, to) => supabase.from('service_cases').select('id, serial_number, dealer_code, region').is('country_code', null).order('id').range(f, to));
      if (cases.length === 0) { alert(t('국가코드가 빈 서비스 건이 없습니다.')); return; }
      const eqs = await fetchAll<any>((f, to) => supabase.from('equipments').select('serial_number, dealer_code').not('dealer_code', 'is', null).order('serial_number').range(f, to));
      const eqDealer: Record<string, string> = Object.fromEntries(eqs.map((e: any) => [e.serial_number, e.dealer_code]));
      const ds = await fetchAll<any>((f, to) => supabase.from('dealers').select('code, country').order('code').range(f, to));
      const dCountry: Record<string, string> = Object.fromEntries(ds.map((d: any) => [d.code, toAlpha3(d.country)]));
      const groups: Record<string, string[]> = {};
      let fromDealer = 0, defaulted = 0, skipped = 0;
      for (const c of cases) {
        const dc = c.dealer_code || eqDealer[c.serial_number];
        let code = dc ? dCountry[dc] : '';
        if (code) fromDealer++;
        else if (!dc && c.region !== 'overseas') { code = 'KOR'; defaulted++; }
        else { skipped++; continue; }
        (groups[code] ||= []).push(c.id);
      }
      const summary = Object.entries(groups).map(([k, v]) => `${k}: ${v.length}${t('건')}`).join('\n');
      if (!confirm(`${t('국가코드가 빈 서비스 건')} ${cases.length}${t('건')}\n\n${summary}\n\n${t('대리점 국가 기준')} ${fromDealer}${t('건')} / ${t('대리점 정보 없음 → KOR')} ${defaulted}${t('건')}${skipped ? ` / ${t('판단 불가(건너뜀)')} ${skipped}${t('건')}` : ''}\n\n${t('이대로 채우시겠습니까?')}`)) return;
      let done = 0; const fails: string[] = [];
      for (const [code, ids] of Object.entries(groups)) {
        for (let i = 0; i < ids.length; i += 200) {
          const part = ids.slice(i, i + 200);
          const { error } = await supabase.from('service_cases').update({ country_code: code }).in('id', part);
          if (error) fails.push(`${code}: ${error.message}`); else done += part.length;
        }
      }
      alert(`${t('국가코드를 채웠습니다.')} ${done}${t('건')}${fails.length ? `\n\n${t('실패')}:\n${fails.join('\n')}` : ''}`);
    } finally { setFillBusy(false); }
  };

  // 📧 알림 메일 테스트 발송 (notify-case 함수)
  const [mailBusy, setMailBusy] = useState(false);
  const sendTestMail = async () => {
    setMailBusy(true);
    const { data, error } = await supabase.functions.invoke('notify-case', { body: { test: true } });
    setMailBusy(false);
    if (error) return alert(`${t("메일 발송 실패")}: ${error.message}`);
    if (!data?.success) return alert(`${t("메일 발송 실패")}: ${data?.message || ''}`);
    alert(`${t("테스트 메일을 보냈습니다.")}\n${(data.to || []).join(', ')}`);
  };

  const dealerName = (code: string | null) => (code ? dealers.find(d => d.code === code)?.name || code : '-');

  const run = async (fn: () => Promise<{ success: boolean; message?: string }>, okMsg?: string) => {
    setBusy(true);
    const res: any = await fn();
    setBusy(false);
    if (!res.success) { alert(`실패: ${res.message}`); return false; }
    if (okMsg) alert(okMsg);
    await loadUsers();
    return true;
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isDealerRole(form.role) && !form.dealer_code) return setCreateMsg(t("❌ 대리점 계정은 대리점을 선택하세요."));
    setBusy(true);
    setCreateMsg(t("계정 생성 중..."));
    const res: any = await createUserAccount({ ...form, dealer_code: isDealerRole(form.role) ? form.dealer_code : null });
    setBusy(false);
    if (res.success) {
      setCreateMsg(`✨ ${form.email} 계정이 생성되었습니다. 초기 비밀번호를 본인에게 따로 전달하세요.`);
      setForm({ email: '', password: '', full_name: '', role: form.role, dealer_code: form.dealer_code });
      loadUsers();
    } else {
      setCreateMsg(`❌ 계정 생성 실패: ${res.message}`);
    }
  };

  const handlePassword = (u: ManagedUser) => {
    const pwd = prompt(`[${u.email}] 새 비밀번호 (8자 이상)`);
    if (!pwd) return;
    if (pwd.length < 8) return alert(t("비밀번호는 8자 이상이어야 합니다."));
    run(() => updateTeamMemberPassword(u.id, pwd), '비밀번호가 변경되었습니다. 본인에게 따로 전달하세요.');
  };

  const handleName = (u: ManagedUser) => {
    const name = prompt(`[${u.email}] 이름`, u.full_name || '');
    if (!name || name === u.full_name) return;
    run(() => updateTeamMemberName(u.id, name));
  };

  const handleSaveRole = async () => {
    if (!editing) return;
    if (isDealerRole(editing.role) && !editing.dealer_code) return alert(t("대리점 계정은 대리점을 선택하세요."));
    const { error } = await supabase.from('profiles')
      .update({ position: editing.position.trim() || null, approval_level: editing.approval_level }).eq('user_id', editing.id);
    if (error) return alert(`${t("직책/결재 권한 저장 실패")}: ${error.message}`);
    const ok = await run(() => updateUserRole(editing.id, editing.role, isDealerRole(editing.role) ? editing.dealer_code : null));
    if (ok) setEditing(null);
  };

  const handleDisable = (u: ManagedUser) => {
    const msg = u.disabled
      ? `[${u.email}] 계정을 다시 활성화할까요?`
      : `[${u.email}] 계정을 비활성화할까요?\n로그인이 차단되며, 작성한 서비스 기록은 그대로 보존됩니다.`;
    if (!confirm(msg)) return;
    run(() => setUserDisabled(u.id, !u.disabled));
  };

  const visible = users.filter(u => showDisabled || !u.disabled);
  const input = 'w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-white outline-none focus:border-blue-500';

  return (
    <div className="min-h-screen bg-slate-900 text-white p-4 md:p-8 font-sans">
      <div className="max-w-6xl mx-auto space-y-8">

        <div className="flex justify-between items-center border-b border-slate-800 pb-4 gap-4">
          <div>
            <h1 className="text-2xl font-black text-white">{t("⚙️ MEKICS 계정 통합 관리 센터")}</h1>
            <p className="text-xs text-slate-400 mt-1">{t("본사 관리자만 사용할 수 있습니다. 계정은 삭제하지 않고 비활성화합니다 (서비스 기록 작성자 이력 보존).")}</p>
          </div>
          <Link href="/" className="bg-slate-800 hover:bg-slate-700 px-4 py-2 rounded-lg text-blue-400 text-sm font-bold transition whitespace-nowrap">
            
            {t("← 메인 포털로")}
          </Link>
        </div>

        {/* 💾 백업 */}
        <section className="bg-slate-800 p-5 rounded-2xl border border-slate-700 flex flex-col md:flex-row md:items-center justify-between gap-3 shadow-xl">
          <div>
            <h2 className="text-lg font-bold text-white">{t("💾 백업 다운로드")}</h2>
            <p className="text-xs text-slate-400 mt-1">{t("데이터 전체와 첨부파일을 zip 파일 하나로 PC에 저장합니다. 매출·가격·서명이 들어 있으니 외부로 보내지 마세요.")}</p>
          </div>
          <button type="button" disabled={!!backupStep} onClick={runBackup}
            className="bg-blue-600 hover:bg-blue-700 disabled:opacity-50 px-4 py-2 rounded-lg text-sm font-bold whitespace-nowrap">
            {backupStep ? `${t("받는 중…")} ${backupStep}` : t("백업 다운로드")}
          </button>
        </section>

        {/* 📧 알림 메일 테스트 */}
        <section className="bg-slate-800 p-5 rounded-2xl border border-slate-700 flex flex-col md:flex-row md:items-center justify-between gap-3 shadow-xl">
          <div>
            <h2 className="text-lg font-bold text-white">{t("📧 알림 메일")}</h2>
            <p className="text-xs text-slate-400 mt-1">{t("고객불만(초도불량 포함)·의료사고 건이 등록되면 지정한 사람에게 메일이 갑니다. 버튼을 누르면 테스트 메일 1통을 보냅니다.")}</p>
          </div>
          <button type="button" disabled={mailBusy} onClick={sendTestMail}
            className="bg-blue-600 hover:bg-blue-700 disabled:opacity-50 px-4 py-2 rounded-lg text-sm font-bold whitespace-nowrap">
            {mailBusy ? t("보내는 중…") : t("테스트 메일 보내기")}
          </button>
        </section>

        {/* 🌐 기존 건 국가코드 */}
        <section className="bg-slate-800 p-5 rounded-2xl border border-slate-700 flex flex-col md:flex-row md:items-center justify-between gap-3 shadow-xl">
          <div>
            <h2 className="text-lg font-bold text-white">{t("🌐 기존 서비스 건 국가코드 채우기")}</h2>
            <p className="text-xs text-slate-400 mt-1">{t("국가코드가 빈 건만 대리점 국가로 채웁니다. 대리점 정보가 없는 건(MSM 국내 건)은 KOR로 채웁니다. 실행 전에 건수를 보여드립니다.")}</p>
          </div>
          <button type="button" disabled={fillBusy} onClick={fillCountryCodes}
            className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 px-4 py-2 rounded-lg text-sm font-bold whitespace-nowrap">
            {fillBusy ? t("처리 중…") : t("국가코드 채우기")}
          </button>
        </section>

        {/* 신규 계정 */}
        <section className="bg-slate-800 p-6 rounded-2xl border border-slate-700 space-y-4 shadow-xl">
          <h2 className="text-lg font-bold text-white">{t("➕ 신규 계정 생성")}</h2>
          {/* autoComplete="off" / new-password: 브라우저가 관리자 본인 계정 정보를 자동으로 채우지 않도록 */}
          <form onSubmit={handleCreate} autoComplete="off" className="grid grid-cols-1 md:grid-cols-6 gap-4 text-sm">
            <div>
              <label className="block text-slate-300 mb-1 font-semibold">{t("이메일 (ID)")}</label>
              <input type="email" required autoComplete="off" name="new-user-email" placeholder="user@company.com"
                value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} className={input} />
            </div>
            <div>
              <label className="block text-slate-300 mb-1 font-semibold">{t("초기 비밀번호")}</label>
              <input type="password" required autoComplete="new-password" placeholder={t("8자 이상")}
                value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} className={input} />
            </div>
            <div>
              <label className="block text-slate-300 mb-1 font-semibold">{t("이름")}</label>
              <input type="text" required autoComplete="off" name="new-user-name" placeholder={t("예: 홍길동 / Ahmet")}
                value={form.full_name} onChange={e => setForm({ ...form, full_name: e.target.value })} className={input} />
            </div>
            <div>
              <label className="block text-slate-300 mb-1 font-semibold">{t("역할")}</label>
              <select value={form.role} onChange={e => setForm({ ...form, role: e.target.value as Role })} className={input}>
                {ROLES.map(r => <option key={r} value={r}>{t(ROLE_LABELS[r])}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-slate-300 mb-1 font-semibold">{t("대리점")}</label>
              {isDealerRole(form.role) ? (
                <DealerPicker dealers={dealerMap} value={form.dealer_code} onChange={code => setForm({ ...form, dealer_code: code })}
                  className={input} placeholder={t("대리점 검색")} />
              ) : (
                <div className={`${input} opacity-40`}>{t("(본사 계정)")}</div>
              )}
              {isDealerRole(form.role) && form.dealer_code && !hasModels(form.dealer_code) && (
                <p className="text-[11px] text-amber-300 mt-1">{t("⚠️ 이 대리점은 거래처 관리에 취급 장비가 선택되지 않아 로그인해도 장비가 보이지 않습니다.")}</p>
              )}
            </div>
            <div className="flex items-end">
              <button type="submit" disabled={busy} className="w-full bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold py-2.5 rounded-xl transition shadow">
                {busy ? t("처리 중...") : t("계정 생성")}
              </button>
            </div>
          </form>
          {createMsg && <p className="text-xs font-bold text-emerald-300 bg-slate-900/60 p-3 rounded-xl border border-slate-700">{createMsg}</p>}
        </section>

        {/* 계정 목록 */}
        <section className="bg-slate-800 p-6 rounded-2xl border border-slate-700 space-y-4 shadow-xl">
          <div className="flex justify-between items-center flex-wrap gap-3">
            <h2 className="text-lg font-bold text-white">{t("👥 계정 목록")}{' '}<span className="text-sm text-slate-400 font-medium">({visible.length}{t("명)")}</span></h2>
            <div className="flex items-center gap-3">
              <label className="text-xs text-slate-300 flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={showDisabled} onChange={e => setShowDisabled(e.target.checked)} /> {' '}{t("비활성 계정 포함")}
              </label>
              <button onClick={loadUsers} className="bg-slate-700 hover:bg-slate-600 text-xs px-3 py-1.5 rounded-lg text-slate-200 transition font-bold">{t("🔄 새로고침")}</button>
            </div>
          </div>

          {listError && (
            <div className="bg-rose-950/80 border border-rose-800 text-rose-300 p-4 rounded-xl text-xs font-bold">⚠️ {listError}</div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm whitespace-nowrap">
              <thead className="bg-slate-900 text-slate-400 text-xs">
                <tr>
                  <th className="p-3">{t("이메일 (ID)")}</th>
                  <th className="p-3">{t("이름")}</th>
                  <th className="p-3">{t("역할")}</th>
                  <th className="p-3">{t("대리점")}</th>
                  <th className="p-3">{t("직책")}</th>
                  <th className="p-3">{t("결재 권한")}</th>
                  <th className="p-3">{t("최근 로그인")}</th>
                  <th className="p-3 text-center">{t("관리")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-700">
                {listLoading && <tr><td colSpan={8} className="p-6 text-center text-slate-400 text-xs">{t("불러오는 중...")}</td></tr>}
                {!listLoading && !listError && visible.length === 0 && <tr><td colSpan={8} className="p-6 text-center text-slate-400 text-xs">{t("계정이 없습니다.")}</td></tr>}
                {visible.map(u => {
                  const isEditing = editing?.id === u.id;
                  return (
                    <tr key={u.id} className={u.disabled ? 'opacity-50' : ''}>
                      <td className="p-3 font-mono font-bold text-blue-300">
                        {u.email}{u.disabled && <span className="ml-2 text-[10px] bg-rose-900 text-rose-200 px-1.5 py-0.5 rounded">{t("비활성")}</span>}
                      </td>
                      <td className="p-3 font-semibold">{u.full_name || '-'}</td>
                      <td className="p-3">
                        {isEditing ? (
                          <select value={editing.role} onChange={e => setEditing({ ...editing, role: e.target.value as Role })} className="bg-slate-900 border border-slate-600 rounded-lg px-2 py-1 text-xs">
                            {ROLES.map(r => <option key={r} value={r}>{t(ROLE_LABELS[r])}</option>)}
                          </select>
                        ) : (
                          <span className={`text-xs px-2.5 py-0.5 rounded font-bold border ${isDealerRole(u.role) ? 'bg-amber-950 text-amber-300 border-amber-800' : 'bg-emerald-950 text-emerald-300 border-emerald-800'}`}>
                            {u.role ? t(ROLE_LABELS[u.role]) : t("권한 없음")}
                          </span>
                        )}
                      </td>
                      <td className="p-3 text-xs">
                        {isEditing ? (
                          isDealerRole(editing.role) ? (
                            <DealerPicker dealers={dealerMap} value={editing.dealer_code} onChange={code => setEditing({ ...editing, dealer_code: code })}
                              className="bg-slate-900 text-white border border-slate-600 rounded-lg px-2 py-1 text-xs w-[220px]" placeholder={t("대리점 검색")} />
                          ) : <span className="text-slate-500">-</span>
                        ) : (
                          <span className="text-slate-300">{isDealerRole(u.role) ? dealerName(u.dealer_code) : '-'}</span>
                        )}
                      </td>
                      <td className="p-3 text-xs">
                        {isEditing ? (
                          <input value={editing.position} onChange={e => setEditing({ ...editing, position: e.target.value })} placeholder={t("예: 그룹장")} className="bg-slate-900 border border-slate-600 rounded-lg px-2 py-1 text-xs w-24" />
                        ) : <span className="text-slate-300">{extra[u.id]?.position || '-'}</span>}
                      </td>
                      <td className="p-3 text-xs">
                        {isEditing ? (
                          <select value={editing.approval_level} onChange={e => setEditing({ ...editing, approval_level: e.target.value as Level })} className="bg-slate-900 border border-slate-600 rounded-lg px-2 py-1 text-xs">
                            {LEVELS.map(l => <option key={l.v} value={l.v}>{t(l.label)}</option>)}
                          </select>
                        ) : (
                          <span className={`px-2 py-0.5 rounded font-bold border ${extra[u.id]?.approval_level === 'final' ? 'bg-emerald-950 text-emerald-300 border-emerald-800' : extra[u.id]?.approval_level === 'review' ? 'bg-sky-950 text-sky-300 border-sky-800' : 'text-slate-500 border-slate-700'}`}>
                            {t(LEVELS.find(l => l.v === (extra[u.id]?.approval_level || 'none'))!.label)}
                          </span>
                        )}
                      </td>
                      <td className="p-3 text-slate-400 text-xs font-mono">{u.last_sign_in_at?.slice(0, 10) || '-'}</td>
                      <td className="p-3">
                        <div className="flex justify-center gap-1.5">
                          {isEditing ? (
                            <>
                              <button onClick={handleSaveRole} disabled={busy} className="bg-emerald-600 hover:bg-emerald-500 text-xs px-3 py-1.5 rounded-lg font-bold">{t("저장")}</button>
                              <button onClick={() => setEditing(null)} className="bg-slate-600 hover:bg-slate-500 text-xs px-3 py-1.5 rounded-lg font-bold">{t("취소")}</button>
                            </>
                          ) : (
                            <>
                              <button onClick={() => setEditing({ id: u.id, role: (u.role || 'hq_engineer') as Role, dealer_code: u.dealer_code || '', position: extra[u.id]?.position || '', approval_level: extra[u.id]?.approval_level || 'none' })} disabled={busy} className="bg-violet-600/80 hover:bg-violet-500 text-xs px-3 py-1.5 rounded-lg font-bold">{t("🛡️ 권한/결재")}</button>
                              <button onClick={() => handlePassword(u)} disabled={busy} className="bg-blue-600/80 hover:bg-blue-500 text-xs px-3 py-1.5 rounded-lg font-bold">{t("🔑 비밀번호")}</button>
                              <button onClick={() => handleName(u)} disabled={busy} className="bg-amber-600/80 hover:bg-amber-500 text-xs px-3 py-1.5 rounded-lg font-bold">{t("✏️ 이름")}</button>
                              <button onClick={() => handleDisable(u)} disabled={busy} className={`${u.disabled ? 'bg-slate-600 hover:bg-slate-500' : 'bg-rose-600/80 hover:bg-rose-500'} text-xs px-3 py-1.5 rounded-lg font-bold`}>
                                {u.disabled ? t("♻️ 활성화") : t("⛔ 비활성화")}
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* 계정별 메뉴 권한표 */}
        <MenuAccess users={visible} saved={menuAccess} dealerName={dealerName} onSaved={loadUsers} />
      </div>
    </div>
  );
}
