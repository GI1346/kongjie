import { emptyTable, type TableData } from './tableModel'

const str = (v: unknown) => v == null ? '' : typeof v === 'string' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v)

function fromRows(headers: unknown[], rows: unknown[][]): TableData | null {
  if (!headers.length || !rows.length) return null
  const values = rows.slice(0, 500)
  const count = Math.min(64, Math.max(headers.length, ...values.map((row) => row.length)))
  const table = emptyTable()
  table.columns = Array.from({ length: count }, (_, i) => ({ id: `field-${i + 1}`, name: str(headers[i]).trim() || `字段 ${i + 1}` }))
  table.rows = values.map((row, i) => ({ id: `row-${i + 1}`, cells: Object.fromEntries(table.columns.map(({ id }, index) => [id, { text: str(row[index]) }])) }))
  return { ...table, nextRowNumber: table.rows.length + 1, rowsFromData: true }
}

function jsonTable(raw: unknown): TableData | null {
  if (Array.isArray(raw)) {
    const rows = raw.filter((v): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)).slice(0, 500)
    if (!rows.length) return null
    const keys = [...new Set(rows.flatMap((row) => Object.keys(row)))].slice(0, 64)
    return fromRows(keys, rows.map((row) => keys.map((k) => Object.hasOwn(row, k) ? row[k] : undefined)))
  }
  if (!raw || typeof raw !== 'object') return null
  const { columns, rows } = raw as { columns?: unknown; rows?: unknown }
  if (Array.isArray(columns) && Array.isArray(rows) && rows.every(Array.isArray)) return fromRows(columns, rows)
  if (Array.isArray(rows)) return jsonTable(rows)
  if ('table' in raw) return jsonTable(raw.table)
  if ('columns' in raw || 'rows' in raw) return null
  const fields = Object.keys(raw)
  return fromRows(fields, [Object.values(raw)])
}

/** The model supplies text only. Image references are accepted through the asset UI/import path. */
export function parseTableFromLlmOutput(source: string): TableData | null {
  const text = source.trim()
  const fences = [...text.matchAll(/```(?:json)?[ \t]*\r?\n([\s\S]*?)```/gi)].map((hit) => hit[1]!)
  const first = text.search(/[[{]/)
  const last = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'))
  for (const candidate of [...fences, text, ...(first >= 0 && last > first ? [text.slice(first, last + 1)] : [])]) {
    try {
      const table = jsonTable(JSON.parse(candidate))
      if (table) return table
    } catch { /* Continue with the next candidate or Markdown. */ }
  }
  const lines = text.split(/\r?\n/)
  const split = (line: string) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((cell) => cell.trim().replaceAll('\\|', '|'))
  const header = lines.findIndex((line, i) => line.includes('|') && Boolean(lines[i + 1]?.includes('|')) && split(lines[i + 1]!).every((cell) => /^:?-{3,}:?$/.test(cell)))
  if (header >= 0) {
    const rows: string[][] = []
    for (const line of lines.slice(header + 2)) {
      if (!line.includes('|')) break
      rows.push(split(line))
    }
    return fromRows(split(lines[header]!), rows)
  }
  return null
}
