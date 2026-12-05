import type { StoragePort, TableName, Row, ProjectCleanupStats } from '../../platform/ports'
import { invalidateAssets } from '../../platform/assetInvalidation'

export const emptyProjectCleanup = (): ProjectCleanupStats => ({ deletedProjects: 0, associatedAssets: 0,
  deletedAssets: 0, deletedLogs: 0, estimatedBytes: 0, freedBytes: 0, assetHashes: [], fileFailures: 0 })

function references(value: unknown, known: Set<string>, into: Set<string>): void {
  if (typeof value === 'string') { if (known.has(value)) into.add(value); return }
  if (!value || typeof value !== 'object' || ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return
  for (const child of Object.values(value)) references(child, known, into)
}
function bytes(row: Row): number {
  return ['bytes', 'thumb', 'preview'].reduce((sum, key) => {
    const val = row[key]
    return sum + (typeof row[key + 'Length'] === 'number' ? Number(row[key + 'Length']) : val instanceof Uint8Array || val instanceof ArrayBuffer ? val.byteLength : 0)
  }, 0)
}

/** Persistent desktop/shared storage executes this under its exclusive backend lock; memory stores use the same reference policy. */
export async function cleanupProjects(storage: StoragePort, cascade: TableName[], ids: readonly string[], inspect: boolean): Promise<ProjectCleanupStats> {
  if (!ids.length) return emptyProjectCleanup()
  let result: ProjectCleanupStats
  if (storage.projectCleanup) result = await storage.projectCleanup(ids, inspect)
  else {
    const tables: TableName[] = ['projects', ...cascade, 'assetLibrary', 'contextKits', 'contextKitVersions', 'inspirationCache', 'presets', 'skills', 'builtinSkills', 'assets']
    result = await storage.transaction(tables, async tx => {
      const stats = emptyProjectCleanup()
      const assets = await tx.query('assets', {}, { includePayload: false })
      const known = new Set(assets.map(row => row.id))
      const candidates = new Set<string>(), keep = new Set<string>()
      const projects = await tx.query('projects', {})
      const targets = new Set(projects.filter(row => ids.includes(row.id) && Number(row.deletedAt) > 0).map(row => row.id))
      stats.deletedProjects = targets.size
      for (const table of tables.filter(table => table !== 'assets')) {
        const rows = table === 'projects' ? projects : await tx.query(table, {})
        for (const row of rows) {
          const remove = table === 'projects' ? targets.has(row.id) : cascade.includes(table) && targets.has(String(row.projectId))
          references(row, known, remove ? candidates : keep)
          if (remove) { if (table === 'runRecords') stats.deletedLogs++; if (!inspect) await tx.delete(table,row.id) }
        }
      }
      for (const row of assets) if (targets.has(String(row.projectId))) candidates.add(row.id)
      stats.associatedAssets = candidates.size
      for (const row of assets) if (candidates.has(row.id) && !keep.has(row.id)) {
        stats.deletedAssets++; stats.assetHashes.push(row.id); stats.estimatedBytes += bytes(row)
        if (!inspect) { await tx.delete('assets',row.id); stats.freedBytes += bytes(row) }
      }
      return stats
    })
  }
  if (!inspect) invalidateAssets(result.assetHashes)
  return result
}
