import { zip, strToU8, type AsyncZippable } from 'fflate'
import { supabase } from './supabase'
import { APP_VERSION } from './version'

// 💾 포털 백업 (관리자): 데이터 전체 + 표 구조 + 첨부파일을 zip 하나로 내려받기
//  - 로그인 비밀번호와 프로그램 소스(GitHub)는 포함되지 않음
//  - audit_log 의 부품 구성 최초 업로드 기록(8만여 건)은 용량 때문에 제외
const PAGE = 4000

// 한 표를 끝까지 읽기 (DB 함수가 관리자 확인 후 마지막 키 다음부터 이어서 돌려줌)
async function readTable(name: string, onRows: (n: number) => void) {
  const rows: unknown[] = []
  let after: string | null = null
  let total = 0
  for (;;) {
    const { data, error } = await supabase.rpc('portal_backup_rows', { p_table: name, p_after: after, p_limit: PAGE })
    if (error) throw new Error(`${name}: ${error.message}`)
    const page = data as { rows: unknown[]; last: string | null; total: number | null }
    if (after === null) total = page.total ?? 0
    for (const r of page.rows) rows.push(r)
    onRows(page.rows.length)
    if (!page.last || page.rows.length < PAGE) break
    after = page.last
  }
  // 빠진 자료가 있으면 완성된 백업처럼 보이지 않도록 중단
  if (rows.length < total) throw new Error(`${name}: ${rows.length} / ${total}`)
  return rows
}

async function listFiles(bucket: string, prefix = ''): Promise<string[]> {
  const out: string[] = []
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabase.storage.from(bucket).list(prefix, { limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } })
    if (error) throw new Error(`${bucket}: ${error.message}`)
    for (const f of data || []) {
      const path = prefix ? `${prefix}/${f.name}` : f.name
      if (f.id) out.push(path)
      else out.push(...await listFiles(bucket, path))
    }
    if (!data || data.length < 1000) return out
  }
}

export async function downloadBackup(onStep: (msg: string) => void) {
  const files: AsyncZippable = {}
  const counts: Record<string, number> = {}

  onStep('표 구조')
  const { data: schema, error } = await supabase.rpc('portal_backup_schema')
  if (error) throw new Error(error.message)
  files['schema.json'] = strToU8(JSON.stringify(schema))

  let total = 0
  const tables = Object.keys(Object.fromEntries((schema as { constraints: { t: string; d: string }[] }).constraints.filter(c => c.d.startsWith('PRIMARY')).map(c => [c.t, 1]))).sort()
  if (tables.length === 0) throw new Error('표 목록을 읽지 못했습니다.')
  for (const name of tables) {
    const rows = await readTable(name, n => { total += n; onStep(`데이터 ${total.toLocaleString()}건`) })
    counts[name] = rows.length
    files[`data/${name}.json`] = strToU8(JSON.stringify(rows))
  }

  const buckets = ((schema as { buckets?: { id: string }[] })?.buckets || []).map(b => b.id)
  let fileCount = 0
  const failed: string[] = []
  for (const b of buckets) {
    for (const path of await listFiles(b)) {
      const { data } = await supabase.storage.from(b).download(path)
      if (!data) { failed.push(`${b}/${path}`); continue }
      files[`files/${b}/${path}`] = [new Uint8Array(await data.arrayBuffer()), { level: 0 }]
      onStep(`첨부파일 ${++fileCount}개`)
    }
  }

  const now = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' })
  files['README_복원안내.txt'] = strToU8([
    `MEKICS Service Portal 백업 (${now}, 포털 버전 ${APP_VERSION})`, '',
    '[포함] data/ = 데이터 전체, files/ = 첨부파일, schema.json = 표 구조와 권한 규칙',
    '[미포함] 로그인 비밀번호, 포털 프로그램 소스(GitHub), 부품 구성의 최초 업로드 이력', '',
    '[복원] 이 zip 파일을 Claude 에게 주고 "포털을 이 백업으로 복원해 줘"라고 요청합니다.',
    '[주의] 매출, 거래처 연락처, 가격, 직원 서명이 들어 있습니다. 메일로 보내거나 GitHub 에 올리지 마세요.', '',
    ...Object.entries(counts).map(([k, v]) => `${k}: ${v}`), `첨부파일: ${fileCount}`,
    ...(failed.length ? ['', '[받지 못한 첨부파일]', ...failed] : []),
  ].join('\r\n'))

  onStep('압축')
  const bin = await new Promise<Uint8Array>((ok, no) => zip(files, { level: 6 }, (e, d) => e ? no(e) : ok(d)))
  const url = URL.createObjectURL(new Blob([bin as BlobPart], { type: 'application/zip' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `[MEKICS] Service Portal Backup_${now.slice(0, 10).replace(/-/g, '')}_${now.slice(11, 16).replace(':', '')}.zip`
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
  return { rows: total, files: fileCount, failed: failed.length }
}
