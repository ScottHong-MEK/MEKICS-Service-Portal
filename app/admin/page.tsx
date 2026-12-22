'use client';

import Link from 'next/link';
import AdminClient from './AdminClient';
import { useIsAdmin } from '@/app/lib/useIsAdmin';
import { useLang } from '@/app/lib/i18n';

export default function AdminPage() {
  const { t } = useLang();
  const isAdmin = useIsAdmin();
  if (isAdmin) return <AdminClient />;
  return (
    <div className="min-h-screen bg-slate-900 text-white flex flex-col items-center justify-center gap-4 p-8">
      <p className="font-bold">{isAdmin === null ? t('확인 중...') : t('관리자만 사용할 수 있는 화면입니다.')}</p>
      {isAdmin === false && <Link href="/" className="text-blue-400 text-sm font-bold">{t('← 메인 포털로')}</Link>}
    </div>
  );
}
