import { zip, strToU8, type AsyncZippable } from 'fflate'
import { supabase } from './supabase'
import { APP_VERSION } from './version'

// 💾 포털 백업 (관리자): 데이터 전체 + 표 구조 + 첨부파일을 zip 하나로 내려받기
//  - 로그인 비밀번호와 프로그램 소스(GitHub)는 포함되지 않음
//  - audit_log 의 부품 구성 최초 업로드 기록(8만여 건)은 용량 때문에 제외
const TABLES: [string, string[]][] = [
  ['approval_documents', ['id']], ['approval_lines', ['id']], ['audit_log', ['id']], ['comments', ['id']], ['dealer_contacts', ['id']],
  ['dealers', ['code']], ['doc_relations', ['complaint_id', 'mr_id']], ['download_files', ['id']], ['equipment_components', ['id']],
  ['equipments', ['serial_number']], ['installations', ['id']], ['linked_docs', ['id']], ['price_history', ['id']], ['price_items', ['id']],
  ['price_models', ['model']], ['price_settings', ['key']], ['price_special', ['dealer_code', 'model', 'order_code']], ['profiles', ['user_id']],
  ['sales_customer_map', ['sales_name']], ['sales_lines', ['id']], ['sales_records', ['id']], ['service_case_links', ['case_id', 'doc_id']],
  ['service_cases', ['id']], ['service_parts', ['id']], ['trade_in_policies', ['id']], ['trade_ins', ['id']], ['warranties', ['id']],
]
const PAGE = 1000

// supabase-js 조회 빌더 (표마다 타입이 달라 any)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Query = any

async function readTable(name: string, keys: string[], onRows: (n: number) => void) {
  const base = (sel: string, opt?: object): Query => {
    const q: Query = supabase.from(name).select(sel, opt)
    return name === 'audit_log' ? q.neq('table_name', 'equipment_components') : q
  }
  const { count, error } = await base('*', { count: 'exact', head: true })
  if (error) throw new Error(`${name}: ${error.message}`)
  const pages = Math.ceil((count || 0) / PAGE)
  const out: unknown[][] = new Array(pages)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(5, pages) }, async () => {
    while (next < pages) {
      const i = next++
      let q = base('*')
      for (const k of keys) q = q.order(k)
      const { data, error: e } = await q.range(i * PAGE, (i + 1) * PAGE - 1)
      if (e) throw new Error(`${name}: ${e.message}`)
      out[i] = data
      onRows(data.length)
    }
  }))
  const rows = out.flat()
  // 빠진 자료가 있으면 완성된 백업처럼 보이지 않도록 중단
  if (rows.length !== (count || 0)) throw new Error(`${name}: ${rows.length} / ${count}`)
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
  for (const [name, keys] of TABLES) {
    const rows = await readTable(name, keys, n => { total += n; onStep(`데이터 ${total.toLocaleString()}건`) })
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
  a.download = `[MEKICS] Service Portal Backup_${now.slice(0, 10).replace(/-/g, '')}.zip`
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
  return { rows: total, files: fileCount, failed: failed.length }
}
