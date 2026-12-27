import { randomBytes } from 'node:crypto'
import { lstat, realpath } from 'node:fs/promises'
import { basename, isAbsolute, join, resolve, sep } from 'node:path'
import { importedRoot, verifyOrigin, type Metadata, type Origin } from './origin.mts'

export type SessionSortKey = 'updated_at' | 'created_at'

/** Only the dedicated local, verified stdio connection may implement this port.
 * Missing thread => null; transport failure => throw, never an empty result. */
export interface NativeReads {
  read(id: string): Promise<unknown>
  attestImport?(id: string, cwd: string): Promise<boolean>
  list(params: {
    sourceKinds: ['cli', 'vscode']; modelProviders: []; currentAccountOnly: false
    archived: boolean; sortKey: SessionSortKey; sortDirection: 'desc'
    limit: number; cursor: string | null
  }): Promise<{data: unknown[]; nextCursor: string | null}>
}

type Detail = Metadata & {
  path: string; cwd: string; updatedAt: number; name: string | null
  preview: string; archived: boolean; taskStatus: TaskStatus
}
export type Summary = {
  id: string; origin: Origin; archived: boolean; cwd: string
  updatedAt: string; name: string | null; preview: string
  imported?: true
}
export type TaskStatus = 'ready' | 'working' | 'needsYou' | 'inactive'
export type TaskSummary = Summary & { taskStatus: TaskStatus }

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
function validId(id: unknown): id is string {
  return typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)
}

function taskStatus(status: unknown): TaskStatus {
  if (object(status)) {
    if (status.type === 'idle') return 'ready'
    if (status.type === 'active') {
      return Array.isArray(status.activeFlags) &&
        status.activeFlags.some(flag => flag === 'waitingOnApproval' || flag === 'waitingOnUserInput')
        ? 'needsYou' : 'working'
    }
  }
  return 'inactive'
}

/** For post-start/resume checks. An unhydrated history row is never execution evidence.
 * cwd is the already-authorized, canonical project directory, not browser input. */
export function localRuntime(value: unknown, id: string, cwd: string, ephemeral = false, attachedTo: string | null = null): boolean {
  if (!object(value) || !validId(id) || value.id !== id || value.cwd !== cwd ||
      !isAbsolute(cwd) || resolve(cwd) !== cwd || value.attachedToThreadId !== attachedTo ||
      value.parentThreadId !== null || value.ephemeral !== ephemeral) return false
  const envs = value.environments
  if (!Array.isArray(envs) || envs.length !== 1) return false
  const env: unknown = envs[0]
  return object(env) && env.environmentId === 'local' && env.cwd === cwd &&
    Array.isArray(env.runtimeWorkspaceRoots) && env.runtimeWorkspaceRoots.length === 1 &&
    env.runtimeWorkspaceRoots[0] === cwd
}

async function detail(home: string, id: string, t: unknown): Promise<Detail | null> {
  if (!object(t) || t.id !== id || t.ephemeral !== false || t.parentThreadId !== null ||
      t.attachedToThreadId !== null || t.extra !== null ||
      (t.forkedFromId !== null && !validId(t.forkedFromId)) ||
      typeof t.path !== 'string' || typeof t.cwd !== 'string' || !isAbsolute(t.cwd) ||
      typeof t.preview !== 'string' || (t.name !== null && typeof t.name !== 'string') ||
      typeof t.updatedAt !== 'number' || !Number.isSafeInteger(t.updatedAt) ||
      t.updatedAt < 0 || t.updatedAt > 8640000000000) return null
  if (t.environments === null) {
    if (!object(t.status) || t.status.type !== 'notLoaded') return null
  } else if (!localRuntime(t, id, t.cwd)) return null

  const archived = t.path.startsWith(join(home, 'archived_sessions') + sep)
  const root = join(home, archived ? 'archived_sessions' : 'sessions')
  if (!t.path.startsWith(root + sep) || resolve(t.path) !== t.path ||
      !basename(t.path).endsWith('-' + id + '.jsonl')) return null
  // Check metadata only; history is read by Codex, not by this adapter.
  try {
    if (await realpath(t.path) !== t.path) return null
    const stat = await lstat(t.path)
    if (!stat.isFile() || stat.uid !== process.getuid?.() || stat.nlink !== 1) return null
  } catch (e) {
    if (object(e) && ['ENOENT','ENOTDIR','ELOOP','EACCES'].includes(String(e.code))) return null
    throw e
  }
  return {id, archived, path: t.path, cwd: t.cwd, name: t.name, preview: t.preview,
    updatedAt: t.updatedAt, ephemeral: false, parentThreadId: null, forkedFromId: t.forkedFromId,
    source: t.source, originator: t.originator, threadSource: t.threadSource,
    taskStatus: taskStatus(t.status)}
}

type Filter = { archived?: boolean; query?: string; cwd?: string; limit?: number; cursor?: string; sortKey?: SessionSortKey }
type Position = { key: string; next: string; expires: number }

export class InvalidCursor extends Error {}

/** Scope one object to one browser session and one server generation.
 * Never reuse after logout, app-server restart or profile change. */
export async function localThreads(expectedHome: string, initializedHome: string, rpc: NativeReads) {
  if (!isAbsolute(expectedHome) || expectedHome === '/' || expectedHome !== initializedHome ||
      await realpath(expectedHome) !== expectedHome) throw new Error('Invalid Codex home')
  const stat = await lstat(expectedHome)
  if (!stat.isDirectory() || stat.uid !== process.getuid?.()) throw new Error('Invalid home owner')
  const positions = new Map<string, Position>()

  async function find(id: string, candidate?: Record<string, unknown>, reads?: Map<string, Promise<unknown>>): Promise<TaskSummary | null> {
    if (!validId(id)) return null
    const chain = new Map<string, Detail>()
    const origin = await verifyOrigin(id, async ancestor => {
      if (!validId(ancestor)) return null
      // Share only the native read within this page. Each chain still verifies
      // origin, file identity, import attestation and candidate metadata.
      const pending = reads?.get(ancestor) ?? rpc.read(ancestor)
      reads?.set(ancestor, pending)
      const row = await detail(expectedHome, ancestor, await pending)
      if (row) chain.set(ancestor, row)
      return row
    }, rpc.attestImport ? async ancestor => {
      const row = chain.get(ancestor)
      return !!row && await rpc.attestImport!(ancestor, row.cwd)
    } : undefined)
    const t = chain.get(id)
    if (!origin || !t) return null
    // The cold index legitimately omits threadSource/forkedFromId. Never copy its preview.
    if (candidate && (candidate.source !== t.source || candidate.originator !== t.originator ||
        candidate.cwd !== t.cwd || candidate.path !== t.path ||
        (candidate.threadSource != null && candidate.threadSource !== t.threadSource) ||
        (candidate.forkedFromId != null && candidate.forkedFromId !== t.forkedFromId))) return null
    return {id, origin, cwd: t.cwd, archived: t.archived, name: t.name,
      ...(importedRoot(t) ? { imported: true as const } : {}),
      preview: t.preview, updatedAt: new Date(t.updatedAt * 1000).toISOString(), taskStatus: t.taskStatus}
  }

  const summary = ({taskStatus: _, ...row}: TaskSummary): Summary => row
  async function page({archived = false, query = '', cwd, limit = 25, cursor, sortKey = 'updated_at'}: Filter = {},
    scope?: ReadonlySet<string>) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new RangeError('limit')
    const needle = query.trim().normalize().toLowerCase()
    const key = JSON.stringify([archived, needle, cwd, limit, sortKey, 'desc',
      scope && [...scope].sort()])
    const position = cursor === undefined ? undefined : positions.get(cursor)
    if (cursor !== undefined && (!position || position.key !== key || position.expires <= Date.now()))
      throw new InvalidCursor()
    let after = position?.next ?? null
    const items: TaskSummary[] = []
    const reads = scope ? new Map<string, Promise<unknown>>() : undefined
    const seen = new Set<string>()
    for (let batch = 0; batch < 8 && items.length < limit; batch++) {
      const n = limit - items.length
      const result = await rpc.list({archived, limit: n, cursor: after, sourceKinds: ['cli','vscode'],
        currentAccountOnly: false, modelProviders: [], sortKey, sortDirection: 'desc'})
      if (!Array.isArray(result.data) || result.data.length > n ||
          (result.nextCursor !== null && (typeof result.nextCursor !== 'string' ||
           !result.nextCursor || after === result.nextCursor))) throw new Error('Invalid native page')
      for (let i = 0; i < result.data.length; i += 4) {
        const rows = await Promise.all(result.data.slice(i, i + 4).map(async row => {
          if (!object(row) || !validId(row.id) || seen.has(row.id) ||
            (scope && (typeof row.cwd !== 'string' || !scope.has(row.cwd)))) return null
          seen.add(row.id)
          return find(row.id, row, reads)
        }))
        for (const t of rows) {
          if (!t || t.archived !== archived || (cwd !== undefined && cwd !== t.cwd) ||
            (scope && !scope.has(t.cwd))) continue
          if (!needle || [t.name ?? '', t.preview, t.cwd].some(x =>
            x.normalize().toLowerCase().includes(needle))) items.push(t)
        }
      }
      after = result.nextCursor
      if (after === null) return {items, nextCursor: null}
    }
    const nextCursor = randomBytes(24).toString('base64url')
    if (positions.size >= 256) positions.delete(positions.keys().next().value!)
    positions.set(nextCursor, {key, next: after!, expires: Date.now() + 300_000})
    return {items, nextCursor}
  }

  return {
    async find(id: string) {
      const row = await find(id)
      return row && summary(row)
    },
    async page(filter?: Filter) {
      const {items, nextCursor} = await page(filter)
      return {items: items.map(summary), nextCursor}
    },
    taskPage: (scope: ReadonlySet<string>, filter: Pick<Filter, 'cursor' | 'query' | 'limit'> = {}) =>
      page(filter, scope),
  }
}
