import { createClient } from '@supabase/supabase-js';

// 포털이 접속하는 Supabase 프로젝트.
// 아래 키는 브라우저용 공개 키(publishable)라 웹페이지에 들어가도 괜찮습니다.
// 데이터 보호는 Supabase 쪽 권한 규칙(RLS)이 담당합니다.
// (.env.local 이나 GitHub Secrets 에 값이 있으면 그걸 우선 사용)
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://edkpwedombigsjchmtoh.supabase.co';
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'sb_publishable_RgDfCHBGu1wF4Cu6s_rZfA_pRCzJ8Yi';

export const supabase = createClient(supabaseUrl, supabaseAnonKey);
