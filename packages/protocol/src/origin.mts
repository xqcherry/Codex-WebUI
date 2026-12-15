/** Applies to thread/read results only, never thread/list.
 * Not an authorization check on its own: callers must bind the native home,
 * validate local execution and recheck every fork ancestor before disclosure.
 */
export const WEB_ORIGIN = 'codex_webui_local'
export const NATIVE_CREATION = Object.freeze({ephemeral: false, threadSource: WEB_ORIGIN})
export type Origin = 'terminal' | 'web'

export type Metadata = {
  id: string
  source: unknown
  originator: unknown
  threadSource: unknown
  forkedFromId: string | null
  parentThreadId: string | null
  ephemeral: boolean
}

export function classifyOrigin(t: Metadata): Origin | null {
  if (t.ephemeral !== false || t.parentThreadId !== null) return null
  const fork = t.forkedFromId !== null
  if (fork && (typeof t.forkedFromId !== 'string' || !t.forkedFromId || t.forkedFromId === t.id)) return null
  // originator may be inherited from the original thread even across clients.
  if (t.originator !== WEB_ORIGIN && t.originator !== 'codex-tui') return null
  if (t.source === 'cli' && t.threadSource === 'user' && (fork || t.originator === 'codex-tui'))
    return 'terminal'
  // The managed daemon reports vscode even for a TUI root. A fork can
  // inherit this originator, so the same triple is ambiguous on forks.
  if (!fork && t.source === 'vscode' && t.originator === 'codex-tui' && t.threadSource === 'user')
    return 'terminal'
  if (t.source === 'vscode' && t.threadSource === WEB_ORIGIN && (fork || t.originator === WEB_ORIGIN))
    return 'web'
  return null
}

export function importedRoot(t: Metadata): boolean {
  return t.ephemeral === false && t.source === 'vscode' && t.originator === WEB_ORIGIN &&
    t.threadSource === null && t.parentThreadId === null && t.forkedFromId === null
}

/** Missing ancestors and cyclic or overlong ancestry fail closed. */
export async function verifyOrigin(
  id: string, readLocal: (id: string) => Promise<Metadata | null>,
  attestImport?: (id: string) => Promise<boolean>,
): Promise<Origin | null> {
  const seen = new Set<string>()
  let origin: Origin | null = null
  while (id && !seen.has(id) && seen.size < 64) {
    seen.add(id)
    const detail = await readLocal(id)
    if (!detail || detail.id !== id) return null
    let current = classifyOrigin(detail)
    // The native importer omits the normal WebUI threadSource. Only a
    // separately attested local import may qualify with this root shape.
    if (!current && attestImport && importedRoot(detail) && await attestImport(id)) current = 'web'
    if (!current) return null
    origin ??= current
    if (detail.forkedFromId === null) return origin
    id = detail.forkedFromId
  }
  return null
}
