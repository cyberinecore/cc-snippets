import type { EngineInterface, PluginOptions, PromptDecoration, Register, RenderElement, RenderInput } from 'claude-code'
import type { Draft, Filter, FormOp, HeldDraft, InlineCap, Library, LoadError, MoveTarget, Snippet, SnippetMode, SnippetSource, SortBy, TrashItem, Usage, View } from '../types'
import { insertAt, redirectEdit } from '../src/caret'
import type { Layout, Placement } from '../src/look'
import { BULLET, DOCK_CHROME, draftRefusalNote, FIELDS, fillRefusalNote, INLINE_CHROME, PAGE_SIZE, PIN_MARK, FORM_TITLE, LOOK, fit, layoutFor, pageSizeOf, metaLine, modeLabel, otherMode, plainLine, previewOf, rowColumns, shortDesc, sourceLetter, padStartCells, textRows, TWIN_NOTE, twinFillNote, wrappedRows } from '../src/look'
import { applyDraftPatch, cleanFolder, effectiveMode, folderOf, isUnder, joinPath, valueOf, mergeSources, parseSnippet, recallValues, rememberValues, replacesGlobal, serializeSnippet, shortSlug, slugFromPath, slugify, titleFromDraft, trashSlug } from '../src/model'
import type { RememberedValues } from '../src/model'
import { clockValues, placeholdersOf, renderBody } from '../src/placeholders'
import { countOf, rank, reorderPinned } from '../src/search'

const libraryRef = { plugin: 'cyberine-snippets', key: 'library' } as const
const usageRef = { plugin: 'cyberine-snippets', key: 'usage' } as const
const queryRef = { plugin: 'cyberine-snippets', key: 'query' } as const
const filterRef = { plugin: 'cyberine-snippets', key: 'filter' } as const
const pageRef = { plugin: 'cyberine-snippets', key: 'page' } as const
const focusedRef = { plugin: 'cyberine-snippets', key: 'focused' } as const
const viewRef = { plugin: 'cyberine-snippets', key: 'view' } as const
const valuesRef = { plugin: 'cyberine-snippets', key: 'values' } as const
const draftRef = { plugin: 'cyberine-snippets', key: 'draft' } as const
const formErrorRef = { plugin: 'cyberine-snippets', key: 'formError' } as const
const pendingCursorRef = { plugin: 'cyberine-snippets', key: 'pendingCursor' } as const
const bodyEditRef = { plugin: 'cyberine-snippets', key: 'bodyEdit' } as const
const endedEditRef = { plugin: 'cyberine-snippets', key: 'endedEdit' } as const
const lateEnterRef = { plugin: 'cyberine-snippets', key: 'lateEnter' } as const
const savedEchoRef = { plugin: 'cyberine-snippets', key: 'savedEcho' } as const
const heldRef = { plugin: 'cyberine-snippets', key: 'held' } as const
const skippedSeenRef = { plugin: 'cyberine-snippets', key: 'skippedSeen' } as const
const staleRef = { plugin: 'cyberine-snippets', key: 'stale' } as const
const noticeRef = { plugin: 'cyberine-snippets', key: 'notice' } as const
const recentRef = { plugin: 'cyberine-snippets', key: 'recent' } as const
const sortRef = { plugin: 'cyberine-snippets', key: 'sort' } as const
const moveRef = { plugin: 'cyberine-snippets', key: 'move' } as const
const trashRef = { plugin: 'cyberine-snippets', key: 'trash' } as const
const pageSizeRef = { plugin: 'cyberine-snippets', key: 'pageSize' } as const
const pinOrderRef = { plugin: 'cyberine-snippets', key: 'pinOrder' } as const
const inlineCapRef = { plugin: 'cyberine-snippets', key: 'inlineCap' } as const
const trashPageRef = { plugin: 'cyberine-snippets', key: 'trashPage' } as const

const PANE = 'snippets'
const TOOLS_GAP = 2
const MIN_PAGED_ROWS = 3
const TAG_LABEL_CELLS = 20
const DETAIL_MIN_BODY = 3
const TRIGGER = ';;'
const SLUG_FIRST = /^[A-Za-z0-9]/
const SLUG_BAD = /[^A-Za-z0-9._-]/
const MAX_FILES = 2000
const MAX_DEPTH = 6
const USAGE_KEY = 'usage'
const RECENT_KEY = 'recent'
const SORT_KEY = 'sort'
const PAGE_SIZE_KEY = 'pageSize'
const PIN_ORDER_KEY = 'pinOrder'
const VALUES_KEY = 'lastValues'
const TRASH_DIR = '.trash'
const TRASH_SHOWN = 15
const SNIPPETS_DIR_OPTION = 'snippets_dir'
const SNIPPETS_DIR_KEY = 'cyberine-snippets.snippets_dir'

const PLUGIN_NAME = 'cyberine-snippets'
const CLEAR_GRACE_MS = 250
const STORE_FAILED_NOTE = 'snippets: could not save usage or settings to disk; they may be lost after this session'
const KEPT_DRAFT_NOTE = 'Your earlier draft is kept: /sn cancel puts it back.'
const NARROW_TRIGGER_NOTE = 'snippets: ;; needs a terminal 110+ columns wide; your draft is back. Type /sn to open the picker at this width.'

type PromptChangeLike = { text: string; cursor: number; origin: { kind: string; name?: string } }

let registeredOptions: PluginOptions = {}
const HOTKEY_ROWS = 10
const DIRECT = '!'
const REFOCUS_MARK = '#refocus-'
const FOLDER_RULE = 'Folder: names of letters, digits, . _ - separated by /, none starting with a dot; empty is the top level'
const ALL_FILTER: Filter = { source: 'all', tag: '' }

function nextSource(cur: Filter['source'], hasProject: boolean): Filter['source'] {
  const order: Array<Filter['source']> = hasProject ? ['all', 'global', 'project'] : ['all', 'global']
  return order[(order.indexOf(cur) + 1) % order.length] ?? 'all'
}

function nextTag(cur: string, tags: readonly string[]): string {
  const order = ['', ...tags]
  return order[(order.indexOf(cur) + 1) % order.length] ?? ''
}

const HELP = [
  '/sn [query]   open the picker, optionally pre-filtered',
  '/sn <slug>!   apply that snippet at once',
  '/sn new       create a snippet',
  '/sn trash     restore a deleted snippet',
  '/sn cancel    stop editing a snippet body in the prompt',
  '/sn reload    re-read the snippet folders',
  '/sn rows [n]  results per page, ' + PAGE_SIZE.min + ' to ' + PAGE_SIZE.max + ' (default ' + PAGE_SIZE.fallback + ')',
  '/sn list      print slug - title per snippet',
  '/sn doctor    print folders, skipped files and duplicate slugs',
].join('\n')

let isWriting = false
let lastPaneRows = 0
let isShellPrompt = false
let refocus: { key: string; n: number } | null = null
let pinMoves: Promise<void> = Promise.resolve()
const unsaved = new Map<string, unknown>()

type Drawn = { node: RenderElement; rows: number | null }

function drawn(rows: number | null, node: RenderElement): Drawn {
  return { node, rows }
}

function pagerLabels(pages: number, current: number): string[] {
  return [...(current > 0 ? ['[ Prev ]'] : []), `page ${current + 1}/${pages}`, ...(current < pages - 1 ? ['[ Next ]'] : [])]
}

type PaneEvent = RenderInput<'Pane', 'terminal' | 'desktop' | 'vscode'>
type FormView = Extract<View, { screen: 'form' }>
type Saved = { slug: string; title: string; path: string; body: string }
type SaveResult = { ok: true; saved: Saved } | { ok: false; error: string }
type ApplyOutcome =
  | { kind: 'filled'; text: string; caret: number; pendingCaret: number | null }
  | { kind: 'submitted' }
  | { kind: 'refused'; reason: string; fill?: true }

function trimSlashes(path: string): string {
  let out = path
  while (out.length > 1 && out.endsWith('/')) out = out.slice(0, -1)
  return out
}

function isSlug(value: string): boolean {
  return SLUG_FIRST.test(value) && !SLUG_BAD.test(value)
}

async function turnPage($: EngineInterface, delta: number, pages: number): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const cur = await $.state.get(pageRef)
    const next = Math.max(0, Math.min(pages - 1, (cur.value ?? 0) + delta))
    const r = await $.state.set(pageRef, next, { ifVersion: cur.version })
    if (r.isSet) return
  }
}

async function patchFilterState($: EngineInterface, patch: Partial<Filter>): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const cur = await $.state.get(filterRef)
    const r = await $.state.set(filterRef, { ...(cur.value ?? ALL_FILTER), ...patch }, { ifVersion: cur.version })
    if (r.isSet) return
  }
}

async function setValue($: EngineInterface, name: string, value: string): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const cur = await $.state.get(valuesRef)
    const r = await $.state.set(valuesRef, { ...(cur.value ?? {}), [name]: value }, { ifVersion: cur.version })
    if (r.isSet) return
  }
}

async function patchDraft($: EngineInterface, fallback: Draft, patch: Partial<Draft>, retitle: string | null): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const cur = await $.state.get(draftRef)
    const next = applyDraftPatch(cur.value ?? fallback, patch, retitle)
    const r = await $.state.set(draftRef, next, { ifVersion: cur.version })
    if (r.isSet) return
  }
}

async function getLibrary($: EngineInterface): Promise<Library | undefined> {
  return (await $.state.get(libraryRef)).value
}

async function byPath($: EngineInterface, path: string): Promise<Snippet | undefined> {
  return (await getLibrary($))?.all.find(s => s.path === path)
}

async function go($: EngineInterface, view: View): Promise<void> {
  await $.state.set(formErrorRef, '')
  await $.state.set(viewRef, view)
  if (view.screen === 'fill' || view.screen === 'form') await claimKeys($, view.screen === 'form' ? 'f:title' : null)
  if (view.screen === 'delete') await claimKeys($, 'cancel')
  if (view.screen === 'move') await claimKeys($, 'm:folder')
  if (view.screen === 'trash') await claimKeys($, firstTrashKey((await $.state.get(trashRef)).value ?? []))
}

function liveKey(key: string): string {
  return refocus?.key === key ? key + REFOCUS_MARK + String(refocus.n) : key
}

function rowKey(path: string): string {
  return liveKey('r:' + path)
}

function rowPath(key: string): string {
  return key.slice(2).split(REFOCUS_MARK)[0] ?? ''
}

async function refocusAfterRedraw($: EngineInterface, key: string): Promise<void> {
  refocus = { key, n: (refocus?.n ?? 0) + 1 }
  await claimKeys($, liveKey(key))
}

function firstTrashKey(items: readonly TrashItem[]): string {
  const first = items[0]
  return first ? 't:' + first.path : 'trash-back'
}

async function backToRow($: EngineInterface, path: string): Promise<void> {
  await go($, { screen: 'list' })
  await $.ui.open({ id: PANE, title: 'Snippets', focus: true, closeOnEscape: true, holdToasts: true, rows: await paneRows($) })
  const onRow = await $.ui.focus({ requestId: PANE, key: rowKey(path) }).catch(() => ({ deny: 'failed' }))
  if (onRow.deny !== undefined) await $.ui.focus({ requestId: PANE, key: 'q' }).catch(() => undefined)
}

async function claimKeys($: EngineInterface, key: string | null): Promise<void> {
  const r = await $.ui.open({ id: PANE, title: 'Snippets', focus: true, closeOnEscape: true, holdToasts: true, rows: await paneRows($) })
  $.ui.log(`focus: reclaim for ${key ?? 'fill form'} isPlaced=${String(r.isPlaced)}`, { to: 'debug' })
  if (key) await $.ui.focus({ requestId: PANE, key }).catch(() => undefined)
}

async function walk($: EngineInterface, dir: string, depth: number, out: Array<{ path: string; mtimeMs: number }>): Promise<void> {
  if (depth > MAX_DEPTH || out.length >= MAX_FILES) return
  const entries = await $.fs.list(dir).catch(() => [])
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    const path = `${dir}/${entry.name}`
    if (entry.kind === 'dir') await walk($, path, depth + 1, out)
    else if (entry.kind === 'file' && entry.name.toLowerCase().endsWith('.md')) out.push({ path, mtimeMs: entry.mtimeMs })
    if (out.length >= MAX_FILES) return
  }
}

async function listSource($: EngineInterface, dir: string): Promise<Array<{ path: string; mtimeMs: number }>> {
  if (!(await $.fs.exists(dir).catch(() => false))) return []
  const files: Array<{ path: string; mtimeMs: number }> = []
  await walk($, dir, 0, files)
  files.sort((a, b) => a.path.localeCompare(b.path))
  return files
}

function fingerprintOf(files: ReadonlyArray<{ path: string; mtimeMs: number }>): string {
  return files.map(f => f.path + '@' + String(f.mtimeMs)).join('\n')
}

async function readSource($: EngineInterface, files: ReadonlyArray<{ path: string; mtimeMs: number }>, source: SnippetSource, errors: LoadError[]): Promise<Snippet[]> {
  const snippets: Snippet[] = []
  for (const file of files) {
    const text = await $.fs.read(file.path).catch((err: unknown) => {
      errors.push({ path: file.path, reason: err instanceof Error ? err.message : String(err) })
      return undefined
    })
    if (text === undefined) continue
    const parsed = parseSnippet(file.path, text, source, file.mtimeMs)
    if (parsed.ok) snippets.push(parsed.snippet)
    else errors.push(parsed.error)
  }
  return snippets
}

function toSlashes(path: string): string {
  return trimSlashes(path.trim().replace(/\\/g, '/'))
}

async function homeDir($: EngineInterface): Promise<string> {
  const home = (await $.env.get('HOME'))?.trim()
  if (home) return toSlashes(home)
  return toSlashes((await $.env.get('USERPROFILE')) ?? '')
}

async function configuredDir($: EngineInterface): Promise<string> {
  const rows = await $.config.list().catch(() => null)
  const row = rows?.find(r => r.key === SNIPPETS_DIR_KEY)
  const value = row ? row.value : registeredOptions[SNIPPETS_DIR_OPTION]
  return typeof value === 'string' ? value.trim() : ''
}

function expandHome(path: string, home: string): string {
  if (path === '~') return home
  if (path.startsWith('~/') || path.startsWith('~\\')) return `${home}/${path.slice(2)}`
  return path
}

async function snippetRoots($: EngineInterface): Promise<Library['roots']> {
  const home = await homeDir($)
  const picked = await configuredDir($)
  const override = picked || ((await $.env.get('CYBERINE_SNIPPETS_DIR')) ?? '').trim()
  const global = override ? toSlashes(expandHome(override, home)) : `${home}/.claude/snippets`
  const repo = await $.session.repo().catch(() => null)
  const root = repo?.root ?? (await $.session.root().catch(() => ''))
  const project = root ? `${toSlashes(root)}/.claude/snippets` : null
  return { global, project: project === global ? null : project }
}

async function readNumbers($: EngineInterface, key: string): Promise<Usage> {
  const raw = await $.store.get(key).catch(() => undefined)
  const out: Usage = {}
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw)) if (typeof v === 'number') out[k] = v
  }
  return out
}

async function saveStored($: EngineInterface, entries: ReadonlyArray<readonly [key: string, value: unknown]>): Promise<boolean> {
  let isSaved = true
  for (const [key, value] of entries) {
    try {
      await $.store.set(key, value)
      unsaved.delete(key)
    } catch (err: unknown) {
      isSaved = false
      unsaved.set(key, value)
      $.ui.log('store: could not write ' + key + ': ' + String(err), { to: 'debug' })
    }
  }
  if (!isSaved) $.ui.toast(STORE_FAILED_NOTE)
  return isSaved
}

async function readSetting($: EngineInterface, key: string): Promise<unknown> {
  return unsaved.has(key) ? unsaved.get(key) : $.store.get(key).catch(() => undefined)
}

async function readUsage($: EngineInterface): Promise<Usage> {
  return readNumbers($, USAGE_KEY)
}

async function readSort($: EngineInterface): Promise<SortBy> {
  const raw = await readSetting($, SORT_KEY)
  return raw === 'recent' ? 'recent' : 'used'
}

async function readPageSize($: EngineInterface): Promise<number> {
  return pageSizeOf(await readSetting($, PAGE_SIZE_KEY))
}

async function readPinOrder($: EngineInterface): Promise<string[]> {
  const raw = await readSetting($, PIN_ORDER_KEY)
  return Array.isArray(raw) ? raw.filter((p): p is string => typeof p === 'string') : []
}

async function writePinOrder($: EngineInterface, order: readonly string[]): Promise<void> {
  const next = [...new Set(order)]
  await saveStored($, [[PIN_ORDER_KEY, next]])
  await $.state.set(pinOrderRef, next)
}

async function renamePinned($: EngineInterface, from: string, to: string): Promise<void> {
  const order = await readPinOrder($)
  if (order.includes(from)) await writePinOrder($, order.map(p => (p === from ? to : p)))
}

async function paneRows($: EngineInterface): Promise<number> {
  return ((await $.state.get(pageSizeRef)).value ?? PAGE_SIZE.fallback) + DOCK_CHROME
}

async function readLastValues($: EngineInterface): Promise<RememberedValues> {
  const raw = await $.store.get(VALUES_KEY).catch(() => undefined)
  const out: RememberedValues = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [key, vals] of Object.entries(raw)) {
    if (!vals || typeof vals !== 'object') continue
    const clean: Record<string, string> = {}
    for (const [k, v] of Object.entries(vals)) if (typeof v === 'string') clean[k] = v
    out[key] = clean
  }
  return out
}

async function reload($: EngineInterface): Promise<Library> {
  const roots = await snippetRoots($)
  const errors: LoadError[] = []
  const globalFiles = await listSource($, roots.global)
  const projectFiles = roots.project ? await listSource($, roots.project) : []
  const globals = await readSource($, globalFiles, 'global', errors)
  const projects = await readSource($, projectFiles, 'project', errors)
  const { snippets, all, duplicates } = mergeSources(globals, projects)
  const fingerprint = fingerprintOf([...globalFiles, ...projectFiles])
  const library: Library = { snippets, all, errors, duplicates, roots, loadedAt: Date.now(), fingerprint }
  await $.state.set(libraryRef, library)
  await $.state.set(staleRef, false)
  await $.state.set(usageRef, await readUsage($))
  await $.state.set(recentRef, await readNumbers($, RECENT_KEY))
  await $.state.set(sortRef, await readSort($))
  await $.state.set(pageSizeRef, await readPageSize($))
  await $.state.set(pinOrderRef, await readPinOrder($))
  return library
}

async function isStale($: EngineInterface, library: Library): Promise<boolean> {
  const roots = await snippetRoots($)
  if (roots.global !== library.roots.global || roots.project !== library.roots.project) return true
  const globalFiles = await listSource($, roots.global)
  const projectFiles = roots.project ? await listSource($, roots.project) : []
  return fingerprintOf([...globalFiles, ...projectFiles]) !== library.fingerprint
}

async function openPicker($: EngineInterface, view: View, query: string): Promise<{ text?: string }> {
  const loaded = await getLibrary($)
  if (!loaded) await reload($)
  else await $.state.set(staleRef, await isStale($, loaded))
  await $.state.set(noticeRef, '')
  await $.state.set(queryRef, query)
  await $.state.set(filterRef, ALL_FILTER)
  await $.state.set(pageRef, 0)
  await $.state.set(focusedRef, null)
  await $.state.set(valuesRef, {})
  await $.state.set(inlineCapRef, null)
  await $.state.set(trashPageRef, 0)
  lastPaneRows = 0
  await go($, view)
  const r = await $.ui.open({ id: PANE, title: 'Snippets', focus: true, closeOnEscape: true, holdToasts: true, rows: await paneRows($) })
  return { text: r.isPlaced ? undefined : 'snippets: the pane could not be placed; widen the terminal or close other dialogs' }
}

async function closePicker($: EngineInterface): Promise<void> {
  await $.ui.close({ id: PANE })
}

async function fillDraft($: EngineInterface, draft: HeldDraft): Promise<{ isFilled: boolean; refusal?: string }> {
  const filled = await $.prompt.fill({ text: draft.text, mode: 'replace', cursor: draft.cursor })
  if (filled.isFilled && filled.cursor !== draft.cursor) await $.state.set(pendingCursorRef, { text: filled.text, cursor: draft.cursor, at: filled.cursor })
  return filled
}

async function restoreHeld($: EngineInterface, why: string): Promise<boolean> {
  const { value: held } = await $.state.get(heldRef)
  $.ui.log(`trigger: restore (${why}), held=${held ? 'yes' : 'no'}`, { to: 'debug' })
  if (!held) return true
  await $.state.set(heldRef, null)
  const filled = await fillDraft($, held).catch((err: unknown) => ({ isFilled: false, refusal: reasonOf(err) }))
  if (filled.isFilled) return true
  await $.state.set(endedEditRef, { title: null, draft: held })
  $.ui.toast('snippets: ' + draftRefusalNote(filled.refusal))
  return false
}

function reasonOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

async function focusFromTrigger($: EngineInterface): Promise<void> {
  const r = await $.ui.open({ id: PANE, title: 'Snippets', focus: true, closeOnEscape: true, holdToasts: true, rows: await paneRows($) })
  const refocusNote = 'trigger: refocus open isPlaced=' + String(r.isPlaced) + (r.isPlaced ? '' : ' reason=' + r.reason)
  $.ui.log(refocusNote, { to: 'debug' })
  if (!r.isPlaced) {
    await $.ui.close({ id: PANE })
    const isBack = await restoreHeld($, 'not placed')
    $.ui.log(`trigger: not placed: ${r.reason}`, { to: 'debug' })
    // DECISION: the narrow-terminal notice is a toast, not $.ui.status, because a status stays pinned under the prompt after /sn opens the picker and shares the one status line with body edit.
    if (isBack) $.ui.toast(NARROW_TRIGGER_NOTE)
  }
}

async function applySnippet($: EngineInterface, s: Snippet, values: Record<string, string>, mode: SnippetMode): Promise<ApplyOutcome> {
  const rendered = renderBody(s.body, values, clockValues(new Date()))
  const { value: holding } = await $.state.get(heldRef)
  if (mode === 'submit' && !holding) {
    const sent = await $.prompt.submit({ text: rendered.text }).catch((err: unknown) => ({ drop: reasonOf(err) }))
    if (sent.drop !== undefined) return { kind: 'refused', reason: sent.drop }
    return { kind: 'submitted' }
  }
  const { value: held } = await $.state.get(heldRef)
  const box = held ?? (await $.prompt.read())
  const hasDraft = box.text.length > 0
  const planned = insertAt(hasDraft ? box : { text: '', cursor: 0 }, rendered.text, rendered.cursor)
  const filled = held
    ? await $.prompt.fill({ text: planned.text, mode: 'replace', cursor: planned.caret })
    : await $.prompt.fill({ text: rendered.text, mode: hasDraft ? 'insert' : 'replace', cursor: planned.caret })
  if (!filled.isFilled) return { kind: 'refused', reason: filled.refusal ?? 'the prompt box did not take the text', fill: true }
  if (held) await $.state.set(heldRef, null)
  const pendingCaret = planned.caret !== filled.cursor && filled.text === planned.text ? planned.caret : null
  return { kind: 'filled', text: filled.text, caret: filled.cursor, pendingCaret }
}

async function applyNow($: EngineInterface, s: Snippet, values: Record<string, string>, wanted: SnippetMode): Promise<void> {
  const library = await getLibrary($)
  const mode = effectiveMode(s, library?.all ?? [], wanted)
  const isFillInstead = mode !== wanted && !(await $.state.get(heldRef)).value
  let outcome = await applySnippet($, s, values, mode)
  if (outcome.kind === 'refused' && outcome.reason === 'dialog') {
    const { value: held } = await $.state.get(heldRef)
    await $.state.set(heldRef, null)
    await closePicker($)
    if (held) await $.state.set(heldRef, held)
    outcome = await applySnippet($, s, values, mode)
  }
  if (outcome.kind === 'refused') {
    $.ui.toast(outcome.fill ? fillRefusalNote(outcome.reason, 'snippet') : `snippets: not applied (${outcome.reason})`)
    return
  }
  await closePicker($)
  if (outcome.kind === 'filled' && outcome.pendingCaret !== null) {
    await $.state.set(pendingCursorRef, { text: outcome.text, cursor: outcome.pendingCaret, at: outcome.caret })
  }
  if (outcome.kind === 'filled' && isFillInstead) $.ui.toast(twinFillNote(s.slug))
  const usage = await readUsage($)
  usage[s.slug] = countOf(usage, s.slug) + 1
  await $.state.set(usageRef, usage)
  const recent = await readNumbers($, RECENT_KEY)
  recent[s.slug] = Date.now()
  await $.state.set(recentRef, recent)
  const entries: Array<[string, unknown]> = [[USAGE_KEY, usage], [RECENT_KEY, recent]]
  const names = placeholdersOf(s.body).map(p => p.name)
  if (names.length > 0) {
    const kept: Record<string, string> = {}
    for (const name of names) kept[name] = valueOf(values, name)
    entries.push([VALUES_KEY, rememberValues(await readLastValues($), s, library?.roots.project ?? null, kept)])
  }
  await saveStored($, entries)
}

async function choose($: EngineInterface, path: string, mode?: SnippetMode): Promise<void> {
  const s = await byPath($, path)
  if (!s) return
  const names = placeholdersOf(s.body)
  if (names.length > 0) {
    const values: Record<string, string> = Object.create(null) as Record<string, string>
    const last = recallValues(await readLastValues($), s, (await getLibrary($))?.roots.project ?? null)
    for (const p of names) values[p.name] = valueOf(last, p.name) || p.default
    await $.state.set(valuesRef, { ...values })
    await go($, { screen: 'fill', path, mode: mode ?? s.mode })
    const first = names[0]
    if (first) await $.ui.focus({ requestId: PANE, key: `v:${first.name}` }).catch(() => undefined)
    return
  }
  await applyNow($, s, {}, mode ?? s.mode)
}

function draftFrom(s: Snippet | undefined, op: FormOp): Draft {
  if (!s) return { title: '', slug: '', desc: '', tags: '', mode: 'fill', source: 'global', body: '', pinned: false }
  return {
    title: op === 'duplicate' ? `${s.title} (copy)` : s.title,
    slug: op === 'duplicate' ? `${s.slug}-copy` : s.slug,
    desc: s.desc,
    tags: s.tags.join(', '),
    mode: s.mode,
    source: s.source,
    body: s.body,
    pinned: op === 'duplicate' ? false : s.pinned,
  }
}

async function startForm($: EngineInterface, op: FormOp, path: string | null, preset?: { slug?: string; body?: string; fromDraft?: boolean }): Promise<void> {
  const s = path ? await byPath($, path) : undefined
  const draft = draftFrom(op === 'new' ? undefined : s, op)
  if (preset?.slug) {
    draft.slug = preset.slug
    draft.title = preset.slug.replace(/[-_.]+/g, ' ')
  }
  if (preset?.body !== undefined) draft.body = preset.body
  if (preset?.fromDraft) {
    draft.title = titleFromDraft(draft.body) || 'Untitled snippet'
    draft.slug = shortSlug(draft.title) || 'snippet'
  }
  await $.state.set(draftRef, draft)
  await go($, { screen: 'form', op, path: op === 'new' ? null : path, fromDraft: preset?.fromDraft })
}

function stamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-')
}

async function insideSnippetRoots($: EngineInterface, ...paths: string[]): Promise<boolean> {
  const lib = await getLibrary($)
  for (const p of paths) {
    const root = [lib?.roots.global, lib?.roots.project].find(r => isUnder(r, p))
    if (!root || !(await landsInside($, root, p))) return false
  }
  return true
}

async function landsInside($: EngineInterface, root: string, path: string): Promise<boolean> {
  const rootReal = await realLanding($, root)
  const pathReal = await realLanding($, path)
  return rootReal !== null && pathReal !== null && isUnder(rootReal, pathReal)
}

async function realLanding($: EngineInterface, path: string): Promise<string | null> {
  let probe = path
  for (;;) {
    const st = await $.fs.stat(probe, { resolve: true }).catch(() => undefined)
    if (st?.realPath) return st.realPath.replace(/\\/g, '/').replace(/\/+$/, '') + (probe === '/' ? path : path.slice(probe.length))
    if (st || probe === '/' || !probe.includes('/')) return null
    probe = probe.slice(0, probe.lastIndexOf('/')) || '/'
  }
}

async function moveFile($: EngineInterface, from: string, to: string): Promise<boolean> {
  if (!(await insideSnippetRoots($, from, to))) return false
  if (await $.fs.exists(to)) return false
  const text = await $.fs.read(from).catch(() => undefined)
  if (typeof text !== 'string') return false
  await $.fs.write(to, text)
  if (!(await $.fs.exists(to))) return false
  if (!(await insideSnippetRoots($, from))) return false
  const isRemoved = await $.fs.remove(from).then(() => true, () => false)
  return isRemoved && !(await $.fs.exists(from))
}

async function createExclusive($: EngineInterface, path: string, text: string): Promise<boolean> {
  if (!(await insideSnippetRoots($, path))) return false
  if (await $.fs.exists(path)) return false
  await $.fs.write(path, text)
  return true
}

async function unchangedOnDisk($: EngineInterface, s: Snippet): Promise<boolean> {
  const stat = await $.fs.stat(s.path).catch(() => undefined)
  return stat !== undefined && stat.mtimeMs === s.mtimeMs
}

async function saveDraft($: EngineInterface, op: FormOp, originalPath: string | null, draft: Draft): Promise<SaveResult> {
  if (isWriting) return { ok: false, error: 'Another save is still running' }
  isWriting = true
  try {
    const title = draft.title.trim()
    const slug = draft.slug.trim() || shortSlug(title)
    if (!title) return { ok: false, error: 'Title is required' }
    if (!isSlug(slug)) return { ok: false, error: 'Slug: letters, digits, . _ - only, starting with a letter or digit' }
    const tags = draft.tags.split(',').map(t => t.trim()).filter(Boolean)
    const original = originalPath ? await byPath($, originalPath) : undefined
    if (op !== 'new' && !original) return { ok: false, error: 'The original file is gone; run /sn reload' }
    const isEdit = op === 'edit' && original !== undefined
    const source: SnippetSource = isEdit ? original.source : draft.source
    const lib = await getLibrary($)
    const root = source === 'project' ? lib?.roots.project : lib?.roots.global
    if (!root) return { ok: false, error: 'No project folder in this session; choose global' }
    const clash = lib?.all.find(s => s.source === source && s.slug === slug && !(isEdit && s.path === original.path))
    if (clash) {
      const taken = new Set(lib?.all.filter(s => s.source === source).map(s => s.slug))
      let n = 2
      while (taken.has(`${slug}-${n}`)) n++
      return { ok: false, error: `A ${source} snippet with slug "${slug}" already exists (${clash.path}); try "${slug}-${n}"` }
    }
    const keepPath = isEdit && (slug === original.slug || slugFromPath(original.path) !== original.slug)
    const path = keepPath && original ? original.path : `${root}/${slug}.md`
    const body = draft.body.replace(/\r\n/g, '\n').trimEnd()
    const text = serializeSnippet({ slug, title, desc: draft.desc.trim(), tags, mode: draft.mode, body, pinned: draft.pinned }, slugFromPath(path))
    const check = parseSnippet(path, text, source)
    if (!check.ok) return { ok: false, error: check.error.reason }
    if (isEdit && !(await unchangedOnDisk($, original))) return { ok: false, error: `${original.path} changed on disk since it was loaded; run /sn reload` }
    if (!(await insideSnippetRoots($, path))) return { ok: false, error: `${path} is outside the snippet folders` }
    if (keepPath) {
      await $.fs.write(path, text)
    } else if (!(await createExclusive($, path, text))) {
      return { ok: false, error: `${path} already exists` }
    }
    if (isEdit && path !== original.path) {
      const isTrashed = await moveFile($, original.path, `${root}/.trash/${original.slug}.${stamp()}.md`)
      if (!isTrashed) $.ui.toast(`snippets: saved ${path}, but could not move away ${original.path}`)
      await renamePinned($, original.path, path)
    }
    await reload($)
    return { ok: true, saved: { slug, title, path, body } }
  } finally {
    isWriting = false
  }
}

async function deleteSnippet($: EngineInterface, path: string): Promise<string> {
  const s = await byPath($, path)
  if (!s) return 'The file is gone; run /sn reload'
  if (!(await unchangedOnDisk($, s))) return `${s.path} changed on disk since it was loaded; run /sn reload`
  const lib = await getLibrary($)
  const root = s.source === 'project' ? lib?.roots.project : lib?.roots.global
  const base = root && s.path.startsWith(`${root}/`) ? root : s.path.slice(0, s.path.lastIndexOf('/'))
  const isMoved = await moveFile($, s.path, `${base}/.trash/${s.slug}.${stamp()}.md`)
  await reload($)
  return isMoved ? '' : `Could not move ${s.path} to the trash folder`
}

async function togglePin($: EngineInterface, s: Snippet): Promise<string> {
  const r = await saveDraft($, 'edit', s.path, { ...draftFrom(s, 'edit'), pinned: !s.pinned })
  if (!r.ok) return r.error
  const order = (await readPinOrder($)).filter(p => p !== s.path)
  await writePinOrder($, s.pinned ? order : [...order, s.path])
  return ''
}

async function moveSnippet($: EngineInterface, path: string, target: MoveTarget): Promise<SaveResult> {
  if (isWriting) return { ok: false, error: 'Another save is still running' }
  isWriting = true
  try {
    const s = await byPath($, path)
    if (!s) return { ok: false, error: 'The file is gone; run /sn reload' }
    const folder = cleanFolder(target.folder)
    if (folder === null) return { ok: false, error: FOLDER_RULE }
    const lib = await getLibrary($)
    const root = target.source === 'project' ? lib?.roots.project : lib?.roots.global
    if (!root) return { ok: false, error: 'No project folder in this session; choose global' }
    const dest = joinPath(root, folder, s.path.slice(s.path.lastIndexOf('/') + 1))
    if (dest === s.path) return { ok: false, error: 'The snippet is already there' }
    const clash = lib?.all.find(x => x.source === target.source && x.slug === s.slug && x.path !== s.path)
    if (clash) return { ok: false, error: 'A ' + target.source + ' snippet with slug "' + s.slug + '" already exists (' + clash.path + ')' }
    if (!(await unchangedOnDisk($, s))) return { ok: false, error: s.path + ' changed on disk since it was loaded; run /sn reload' }
    if (await $.fs.exists(dest)) return { ok: false, error: dest + ' already exists' }
    if (!(await moveFile($, s.path, dest))) return { ok: false, error: 'Could not move ' + s.path + ' to ' + dest }
    await renamePinned($, s.path, dest)
    await reload($)
    return { ok: true, saved: { slug: s.slug, title: s.title, path: dest, body: s.body } }
  } finally {
    isWriting = false
  }
}

async function listTrash($: EngineInterface): Promise<TrashItem[]> {
  const lib = (await getLibrary($)) ?? (await reload($))
  const items: TrashItem[] = []
  const sources: Array<[SnippetSource, string | null]> = [['global', lib.roots.global], ['project', lib.roots.project]]
  for (const [source, root] of sources) {
    if (!root) continue
    const dir = root + '/' + TRASH_DIR
    if (!(await landsInside($, root, dir))) continue
    const entries = await $.fs.list(dir).catch(() => [])
    for (const entry of entries) {
      if (entry.kind !== 'file' || !entry.name.toLowerCase().endsWith('.md')) continue
      const path = dir + '/' + entry.name
      if (!(await landsInside($, root, path))) continue
      const slug = trashSlug(entry.name)
      const text = await $.fs.read(path).catch(() => '')
      const parsed = parseSnippet(path, typeof text === 'string' ? text : '', source, entry.mtimeMs)
      items.push({ path, source, slug, title: parsed.ok ? parsed.snippet.title : slug, mtimeMs: entry.mtimeMs })
    }
  }
  return items.sort((a, b) => b.mtimeMs - a.mtimeMs)
}

async function restoreTrash($: EngineInterface, item: TrashItem): Promise<string> {
  const lib = await getLibrary($)
  const root = item.source === 'project' ? lib?.roots.project : lib?.roots.global
  if (!root) return 'No ' + item.source + ' folder in this session'
  const dest = root + '/' + item.slug + '.md'
  if (await $.fs.exists(dest)) return dest + ' already exists; rename or delete it first'
  if (!(await moveFile($, item.path, dest))) return 'Could not restore ' + item.path
  await reload($)
  await $.state.set(trashRef, await listTrash($))
  return ''
}

async function openTrash($: EngineInterface): Promise<{ text?: string }> {
  const opened = await openPicker($, { screen: 'list' }, '')
  await $.state.set(trashRef, await listTrash($))
  await go($, { screen: 'trash' })
  return opened
}

function bodyEditHint(title: string, text: string): PromptDecoration {
  return { start: text.length, end: text.length, virtualText: `  (Enter saves "${title}", /sn cancel stops)`, dimColor: true }
}

async function repaintHint($: EngineInterface): Promise<void> {
  try {
    const { value: editing } = await $.state.get(bodyEditRef)
    if (!editing || editing.paused) return
    const painted = await $.prompt.paint({ text: editing.text, decorations: [bodyEditHint(editing.title, editing.text)] })
    if (!painted.isPainted) $.ui.log('hint: not painted', { to: 'debug' })
  } catch (err: unknown) {
    $.ui.log('hint: not painted: ' + String(err), { to: 'debug' })
  }
}

async function editBodyInPrompt($: EngineInterface, target: Saved): Promise<void> {
  await closePicker($)
  const filled = await $.prompt.fill({ text: target.body, mode: 'replace', decorations: [bodyEditHint(target.title, target.body)] })
  if (!filled.isFilled) {
    $.ui.toast(fillRefusalNote(filled.refusal, 'body'))
    await restoreHeld($, 'body not filled')
    return
  }
  const { value: held } = await $.state.get(heldRef)
  await $.state.set(heldRef, null)
  await $.state.set(lateEnterRef, null)
  await $.state.set(bodyEditRef, { slug: target.slug, title: target.title, path: target.path, text: target.body, paused: false, seq: 0, ...(held && held.text ? { draft: held } : {}) })
  $.ui.status(editingStatus(target.title))
}

function withoutSavedBody(text: string, body: string): string | null {
  if (text === body) return ''
  return text.endsWith(`\n${body}`) ? text.slice(0, -body.length - 1) : null
}

function editingStatus(title: string): string {
  return `Editing snippet "${title}": Enter saves it, /sn cancel stops`
}

function pausedStatus(title: string): string {
  return `Paused editing snippet "${title}": come back to your edited text to resume, /sn cancel stops`
}

function changedWhileAwayNote(title: string): string {
  return `snippets: paused editing "${title}"; the prompt changed while the plugin was not running, so Enter sends it to Claude instead of saving it. /sn cancel stops.`
}

function stoppedNote(title: string, hasDraft: boolean): string {
  return `snippets: stopped editing "${title}"; nothing was saved` + (hasDraft ? '. ' + KEPT_DRAFT_NOTE : '')
}

async function endAfterClear($: EngineInterface, path: string, seq: number): Promise<void> {
  const { value: editing } = await $.state.get(bodyEditRef)
  if (!editing || editing.path !== path || editing.seq !== seq) return
  await endBodyEdit($)
  if (!editing.paused) await $.state.set(lateEnterRef, editing)
  $.ui.toast(stoppedNote(editing.title, editing.draft !== undefined))
}

async function reopenForLateEnter($: EngineInterface, submitted: string): Promise<void> {
  const { value: late } = await $.state.get(lateEnterRef)
  if (!late) return
  await $.state.set(lateEnterRef, null)
  const { value: editing } = await $.state.get(bodyEditRef)
  if (editing || late.text.trim() !== submitted.trim()) return
  await $.state.set(bodyEditRef, late)
  $.ui.status(editingStatus(late.title))
}

async function dropLateEnter($: EngineInterface, boxText: string): Promise<void> {
  const { value: late } = await $.state.get(lateEnterRef)
  if (late && boxText.trim() === late.text.trim()) await $.state.set(lateEnterRef, null)
}

async function endBodyEdit($: EngineInterface, saved = false): Promise<void> {
  const { value: editing } = await $.state.get(bodyEditRef)
  const { value: earlier } = await $.state.get(endedEditRef)
  const ended = !saved && editing ? { title: editing.title } : null
  await $.state.set(endedEditRef, editing?.draft ? { title: editing.title, draft: editing.draft } : earlier?.draft ? earlier : ended)
  await $.state.set(bodyEditRef, null)
  $.ui.status(undefined)
}

async function cancelEdit($: EngineInterface): Promise<string> {
  await $.state.set(lateEnterRef, null)
  const { value: editing } = await $.state.get(bodyEditRef)
  const { value: ended } = await $.state.get(endedEditRef)
  if (editing) await endBodyEdit($)
  if (editing && !editing.draft) return stoppedNote(editing.title, ended?.draft !== undefined)
  const stopped = editing ?? ended
  if (!stopped) return 'snippets: nothing was being edited'
  if (!stopped.draft) return `snippets: editing "${stopped.title}" had already stopped; nothing was saved`
  const note = editing ? stoppedNote(editing.title, false) : stopped.title === null ? 'snippets: no edit was open' : `snippets: editing "${stopped.title}" had already stopped`
  const filled = await fillDraft($, stopped.draft)
  if (!filled.isFilled) return `${note}. ${draftRefusalNote(filled.refusal)}`
  await $.state.set(endedEditRef, editing ? { title: editing.title } : null)
  return `${note}. Your draft is back in the prompt.`
}

async function keepOpenEdit($: EngineInterface): Promise<void> {
  const { value: editing } = await $.state.get(bodyEditRef)
  if (!editing) return
  const box = await $.prompt.read()
  const isOtherText = !editing.paused && box.text !== '' && box.text !== editing.text
  if (isOtherText) {
    await $.state.set(bodyEditRef, { ...editing, paused: true })
    $.ui.toast(changedWhileAwayNote(editing.title))
  }
  $.ui.status(editing.paused || isOtherText ? pausedStatus(editing.title) : editingStatus(editing.title))
  if (box.text === '') $.clock.after(CLEAR_GRACE_MS, () => { void endAfterClear($, editing.path, editing.seq) })
  else $.clock.after(0, () => { void repaintHint($) })
}

async function keepHeldDraft($: EngineInterface): Promise<void> {
  const { value: held } = await $.state.get(heldRef)
  if (!held) return
  const panes = await $.ui.panes().catch(() => [])
  if (!panes.some(p => p.id === PANE && p.isPlaced)) $.clock.after(0, () => { void focusFromTrigger($) })
}

async function noteSkipped($: EngineInterface, errors: readonly LoadError[]): Promise<void> {
  if (errors.length === 0) return
  const files = errors.map(err => err.path).sort().join('\n')
  const seen = await $.state.get(skippedSeenRef)
  if (seen.value?.includes(files)) return
  const claimed = await $.state.set(skippedSeenRef, [...(seen.value ?? []), files], { ifVersion: seen.version })
  if (claimed.isSet) $.ui.toast(`snippets: ${errors.length} snippet file(s) skipped, run /sn doctor`, { place: 'bar', key: 'skipped-files' })
}

async function paneLimit($: EngineInterface, e: PaneEvent): Promise<number | null> {
  const bodyRows = e.props.scroll.bodyRows
  if (e.props.placement !== 'inline') return bodyRows > 0 ? bodyRows : null
  const cap = (await $.state.get(inlineCapRef)).value ?? null
  return cap && cap.viewportRows === (e.viewport?.rows ?? 0) ? cap.bodyRows : null
}

async function drawScreen($: EngineInterface, e: PaneEvent, view: View, limit: number | null): Promise<Drawn> {
  switch (view.screen) {
    case 'detail':
      return renderDetail($, e, view.path, limit)
    case 'fill':
      return renderFill($, e, view.path, view.mode)
    case 'form':
      return renderForm($, e, view, limit)
    case 'delete':
      return renderDelete($, e, view.path, view.back)
    case 'move':
      return renderMove($, e, view.path)
    case 'trash':
      return renderTrash($, e, limit)
    default:
      return renderList($, e, limit)
  }
}

async function renderPane($: EngineInterface, e: PaneEvent) {
  const view = (await $.state.get(viewRef)).value ?? { screen: 'list' }
  const drawn = await drawScreen($, e, view, await paneLimit($, e))
  learnInlineLimit($, e, drawn.rows, (await $.state.get(inlineCapRef)).value ?? null)
  return drawn.node
}

function learnInlineLimit($: EngineInterface, e: PaneEvent, rows: number | null, cap: InlineCap | null): void {
  if (e.props.placement !== 'inline') {
    lastPaneRows = 0
    return
  }
  const bodyRows = e.props.scroll.bodyRows
  const viewportRows = e.viewport?.rows ?? 0
  const clipsLastTree = bodyRows > 0 && bodyRows < lastPaneRows
  lastPaneRows = rows ?? 0
  if (clipsLastTree && rows !== null && bodyRows < rows && (cap?.bodyRows !== bodyRows || cap.viewportRows !== viewportRows)) {
    $.clock.after(0, () => { void $.state.set(inlineCapRef, { bodyRows, viewportRows }) })
  } else if (cap && cap.viewportRows === viewportRows && bodyRows > cap.bodyRows) {
    $.clock.after(0, () => { void $.state.set(inlineCapRef, null) })
  }
}

function gone($: EngineInterface, e: PaneEvent, what: string): RenderElement {
  const { Box, Text, Button } = $.ui.resolve(e)
  return (
    <Box flexDirection="column">
      <Text key="gone" {...LOOK.error}>{`${what} is gone (reloaded, renamed or deleted)`}</Text>
      <Button plain key="back" autoFocus onPress={() => { void go($, { screen: 'list' }) }}>[ Back ]</Button>
    </Box>
  )
}

async function renderList($: EngineInterface, e: PaneEvent, limit: number | null): Promise<Drawn> {
  const { Box, Text, Button, Input } = $.ui.resolve(e)
  const library = (await $.state.get(libraryRef)).value
  const usage = (await $.state.get(usageRef)).value ?? {}
  const recent = (await $.state.get(recentRef)).value ?? {}
  const sortBy: SortBy = (await $.state.get(sortRef)).value ?? 'used'
  const query = (await $.state.get(queryRef)).value ?? ''
  const filter = (await $.state.get(filterRef)).value ?? ALL_FILTER
  const page = (await $.state.get(pageRef)).value ?? 0
  const pageSize = (await $.state.get(pageSizeRef)).value ?? PAGE_SIZE.fallback
  const pinOrder = (await $.state.get(pinOrderRef)).value ?? []
  const focused = (await $.state.get(focusedRef)).value ?? null
  const { value: held } = await $.state.get(heldRef)
  const { value: stale } = await $.state.get(staleRef)
  const notice = (await $.state.get(noticeRef)).value ?? ''
  const all = library?.snippets ?? []
  const everySnippet = library?.all ?? []
  const placement: Placement = e.props.placement === 'inline' ? 'inline' : 'dock'
  const cols = Math.max(20, e.props.bodyColumns - 1)
  const matches = (q: string, f: Filter, order: readonly string[] = pinOrder) => rank(all.filter(s => (f.source === 'all' || s.source === f.source) && (!f.tag || s.tags.includes(f.tag))), q, usage, { recent, by: sortBy, pinOrder: order })
  const hits = matches(query, filter)
  const tags = [...new Set(all.filter(s => filter.source === 'all' || s.source === filter.source).flatMap(s => s.tags))].sort()
  const tagLabel = '[ Tag: ' + fit((filter.tag || 'all').replace(/\s+/g, ' '), TAG_LABEL_CELLS) + ' ]'
  const toolLabels = (focus: Snippet | undefined, pinnedTools: boolean) => [
    '[ New ]', '[ Reload ]', `[ Source: ${filter.source} ]`,
    ...(tags.length > 0 ? [tagLabel] : []),
    '[ Sort: ' + sortBy + ' ]',
    ...(focus ? ['o: Details', 'd: Delete', focus.pinned ? 'p: Unpin' : 'p: Pin'] : []),
    ...(pinnedTools ? ['k: Up', 'j: Down'] : []),
  ]
  const draftRows = held && held.text.trim() ? 2 : 0
  const topRows = (stale ? 1 : 0) + draftRows + 1
  const toolsWrap = wrappedRows(toolLabels(hits[0], hits.some(s => s.pinned)), cols, TOOLS_GAP) - 1
  const twinRows = hits.some(s => replacesGlobal(s, everySnippet)) ? 1 : 0
  const extraRows = draftRows + (stale ? 1 : 0) + toolsWrap + twinRows + 1
  const budget = placement === 'dock' ? e.props.scroll.bodyRows : Math.min(pageSize + INLINE_CHROME + twinRows, limit ?? Infinity)
  const planFor = (layout: Layout, compact: boolean) => {
    const size = layout.rows
    const pages = Math.max(1, Math.ceil(hits.length / size))
    const current = Math.min(page, pages - 1)
    const shown = hits.slice(current * size, current * size + size)
    const focusedHit = hits.find(s => s.path === focused) ?? shown[0]
    const previewText = !focusedHit || layout.previewLines === 0
      ? []
      : layout.previewLines === 1
        ? [plainLine(shortDesc(focusedHit))].filter(l => l.trim() !== '')
        : previewOf(focusedHit, layout.previewLines).filter(l => l.trim() !== '')
    const isTwin = focusedHit !== undefined && replacesGlobal(focusedHit, everySnippet)
    const pager = compact && pages > 1 ? pagerLabels(pages, current) : []
    const toolRows = wrappedRows([...pager, ...toolLabels(focusedHit, Boolean(focusedHit?.pinned))], cols, TOOLS_GAP)
    const previewRows = previewText.length > 0 ? 1 + (focusedHit?.desc && layout.showDesc ? 1 : 0) + previewText.length : 0
    const rows = topRows + (layout.hasMargins ? 2 : 0) + (shown.length || 2) + (!compact && pages > 1 ? 1 : 0) + (isTwin ? 1 : 0) + previewRows + toolRows + (compact ? 0 : 1)
    return { layout, compact, size, pages, current, shown, focusedHit, isTwin, previewText, rows }
  }
  let plan = planFor(layoutFor(placement, budget, extraRows, pageSize), false)
  const overflows = limit !== null && plan.rows > limit
  if (limit !== null && (overflows || (plan.pages > 1 && plan.size < MIN_PAGED_ROWS))) {
    const worstTools = wrappedRows([...pagerLabels(99, 1), ...toolLabels(hits[0], hits.some(s => s.pinned))], cols, TOOLS_GAP)
    const rows = Math.max(1, Math.min(pageSize, limit - topRows - twinRows - worstTools))
    if (overflows || rows > plan.size) plan = planFor({ rows, previewLines: 0, showDesc: false, hasMargins: false }, true)
  }
  const { layout, compact, size, pages, current, shown, focusedHit, isTwin, previewText } = plan
  const col = rowColumns(cols, shown.map(s => s.slug))
  const errors = library?.errors.length ?? 0
  const hasProject = Boolean(library?.roots.project)

  const setQuery = (v: string) => {
    void $.state.set(noticeRef, '')
    void $.state.set(queryRef, v)
    void $.state.set(pageRef, 0)
    void $.state.set(focusedRef, null)
  }
  const submitSearch = (v: string) => {
    void (async () => {
      const f = (await $.state.get(filterRef)).value ?? ALL_FILTER
      const top = matches(v, f)[0]
      if (top) await choose($, top.path)
    })()
  }
  const turn = (delta: number) => () => {
    void (async () => {
      await turnPage($, delta, pages)
      await $.state.set(focusedRef, null)
      const now = (await $.state.get(pageRef)).value ?? 0
      const forward = now < pages - 1
      const back = now > 0
      await refocusAfterRedraw($, delta > 0 ? (forward ? 'next' : 'prev') : (back ? 'prev' : 'next'))
    })()
  }
  const patchFilter = (patch: Partial<Filter>, from?: 'src' | 'tag') => {
    void (async () => {
      await patchFilterState($, patch)
      await $.state.set(pageRef, 0)
      await $.state.set(focusedRef, null)
      if (from) await refocusAfterRedraw($, from)
    })()
  }
  const openNew = () => { void startForm($, 'new', null) }
  const settleOn = async (path: string) => {
    const order = (await $.state.get(pinOrderRef)).value ?? []
    const at = matches(query, filter, order).findIndex(s => s.path === path)
    if (at >= 0) await $.state.set(pageRef, Math.floor(at / size))
    await $.state.set(focusedRef, path)
    await refocusAfterRedraw($, 'r:' + path)
  }
  const pinFocused = (s: Snippet) => () => {
    void (async () => {
      const err = await togglePin($, s)
      await $.state.set(noticeRef, err)
      await settleOn(s.path)
    })()
  }
  const shiftPinned = (s: Snippet, delta: -1 | 1) => () => {
    pinMoves = pinMoves.then(async () => {
      const order = (await $.state.get(pinOrderRef)).value ?? []
      const full = rank(all.filter(x => x.pinned), '', usage, { recent, by: sortBy, pinOrder: order }).map(x => x.path)
      const next = reorderPinned(full, matches(query, filter, order).filter(x => x.pinned).map(x => x.path), s.path, delta)
      if (!next) return
      await writePinOrder($, next)
      await settleOn(s.path)
    }).catch((err: unknown) => { $.ui.log('pin move failed: ' + String(err), { to: 'debug' }) })
  }
  const toggleSort = () => {
    void (async () => {
      const next: SortBy = sortBy === 'used' ? 'recent' : 'used'
      await saveStored($, [[SORT_KEY, next]])
      await $.state.set(sortRef, next)
      await $.state.set(pageRef, 0)
      await $.state.set(focusedRef, null)
    })()
  }
  const reloadNow = () => {
    void (async () => {
      const lib = await reload($)
      await $.state.set(focusedRef, null)
      const skippedNote = lib.errors.length > 0 ? ', ' + String(lib.errors.length) + ' skipped' : ''
      await $.state.set(noticeRef, 'reloaded ' + String(lib.snippets.length) + skippedNote)
    })()
  }
  const staleRow = stale ? (
    <Box key="stale" flexDirection="row" columnGap={2}>
      <Text key="stale-t" {...LOOK.error} wrap="truncate-end">Snippet files changed on disk.</Text>
      <Button plain key="stale-reload" onPress={reloadNow}>[ Reload ]</Button>
    </Box>
  ) : null
  const hasDraft = Boolean(held && held.text.trim())
  const saveDraftButton = hasDraft ? (
    <Box key="save-draft-row" flexDirection="column">
      <Button plain key="save-draft" onPress={() => { void startForm($, 'new', null, { body: held?.text ?? '', fromDraft: true }) }}>[ Save this draft as a snippet ]</Button>
      <Text key="save-draft-preview" {...LOOK.meta} wrap="truncate-end">{`  "${(held?.text ?? '').replace(/\s+/g, ' ').trim()}"  (Up from search)`}</Text>
    </Box>
  ) : null

  if (all.length === 0) {
    return drawn(null,
      <Box flexDirection="column" gap={1}>
        <Text key="empty" {...LOOK.heading}>No snippets yet</Text>
        {saveDraftButton}
        <Text key="where" {...LOOK.meta} wrap="wrap">{'Add .md files under ' + (library?.roots.global ?? '~/.claude/snippets') + (hasProject ? ' or ' + (library?.roots.project ?? '') : '') + ', or create one here.'}</Text>
        {errors > 0 ? <Text key="errs" {...LOOK.error}>{`${errors} file(s) skipped, run /sn doctor`}</Text> : null}
        {notice ? <Text key="notice" {...LOOK.meta}>{notice}</Text> : null}
        {staleRow}
        <Box key="empty-acts" flexDirection="row" columnGap={2}>
          <Button plain key="new-empty" variant="primary" autoFocus onPress={openNew}>[ New snippet ]</Button>
          <Button plain key="reload" onPress={reloadNow}>[ Reload ]</Button>
        </Box>
      </Box>
    )
  }

  return drawn(plan.rows, (
    <Box flexDirection="column" paddingRight={1}>
      {staleRow}
      {saveDraftButton}
      <Input key="q" label="Search " autoFocus placeholder="type to filter" value={query} submitLabel="use top hit" onInput={setQuery} onSubmit={submitSearch} />
      <Box key="results" flexDirection="column" marginTop={layout.hasMargins ? 1 : 0} paddingLeft={1}>
        {shown.length === 0 ? (
          <Box key="none" flexDirection="column">
            <Text key="none-t" {...LOOK.meta}>No matches</Text>
            <Box key="none-acts" flexDirection="row" gap={2}>
              <Button plain key="clear-q" onPress={() => setQuery('')}>[ Clear search ]</Button>
              {filter.source !== 'all' || filter.tag ? <Button plain key="clear-f" onPress={() => patchFilter(ALL_FILTER)}>[ Clear filters ]</Button> : null}
            </Box>
          </Box>
        ) : null}
        {shown.map((s, i) => (
          <Box key={`row-${s.path}`} flexDirection="row" columnGap={2}>
            <Box key={`t-${s.path}`} flexGrow={1}>
              {i < HOTKEY_ROWS ? <Button key={rowKey(s.path)} plain hotkey={String((i + 1) % 10)} onPress={() => { void choose($, s.path) }}>{fit(s.title, col.title - 1)}</Button> : <Button key={rowKey(s.path)} plain onPress={() => { void choose($, s.path) }}>{BULLET + fit(s.title, col.title)}</Button>}
            </Box>
            {col.showMode ? <Text key={`mo:${s.path}`} {...LOOK.meta}>{effectiveMode(s, everySnippet, s.mode).padEnd(6)}</Text> : null}
            <Text key={`sl:${s.path}`} {...LOOK.accent}>{padStartCells(fit(s.slug, col.slug), col.slug)}</Text>
            <Text key={`b:${s.path}`} {...LOOK.badge}>{sourceLetter(s) + (s.pinned ? PIN_MARK : ' ')}</Text>
          </Box>
        ))}
      </Box>
      {pages > 1 && !compact ? (
        <Box key="pager" flexDirection="row" gap={2}>
          {current > 0 ? <Button plain key={liveKey('prev')} onPress={turn(-1)}>[ Prev ]</Button> : null}
          <Text key="pg" {...LOOK.meta}>{`page ${current + 1}/${pages}`}</Text>
          {current < pages - 1 ? <Button plain key={liveKey('next')} onPress={turn(1)}>[ Next ]</Button> : null}
        </Box>
      ) : null}
      {isTwin ? <Text key="twin" {...LOOK.badge} wrap="truncate-end">{TWIN_NOTE}</Text> : null}
      {previewText.length > 0 ? (
        <Box key="preview" flexDirection="column">
          <Text key="rule" {...LOOK.rule}>{'\u2500'.repeat(Math.max(8, cols))}</Text>
          {focusedHit?.desc && layout.showDesc ? <Text key="p-desc" {...LOOK.meta} wrap="truncate-end">{focusedHit.desc}</Text> : null}
          {previewText.map((line, i) => <Text key={`p-l${i}`} wrap="truncate-end">{line}</Text>)}
        </Box>
      ) : null}
      <Box key="tools" flexDirection="row" flexWrap="wrap" columnGap={TOOLS_GAP} marginTop={layout.hasMargins ? 1 : 0}>
        {compact && pages > 1 && current > 0 ? <Button plain key={liveKey('prev')} onPress={turn(-1)}>[ Prev ]</Button> : null}
        {compact && pages > 1 ? <Text key="pg" {...LOOK.meta}>{`page ${current + 1}/${pages}`}</Text> : null}
        {compact && pages > 1 && current < pages - 1 ? <Button plain key={liveKey('next')} onPress={turn(1)}>[ Next ]</Button> : null}
        <Button plain key="new" onPress={openNew}>[ New ]</Button>
        <Button plain key="reload" onPress={reloadNow}>[ Reload ]</Button>
        <Button plain key={liveKey('src')} onPress={() => patchFilter({ source: nextSource(filter.source, hasProject) }, 'src')}>{`[ Source: ${filter.source} ]`}</Button>
        {tags.length > 0 ? <Button plain key={liveKey('tag')} onPress={() => patchFilter({ tag: nextTag(filter.tag, tags) }, 'tag')}>{tagLabel}</Button> : null}
        <Button plain key="sort" onPress={toggleSort}>{'[ Sort: ' + sortBy + ' ]'}</Button>
        {focusedHit ? <Button plain key="details" hotkey="o" onPress={() => { void go($, { screen: 'detail', path: focusedHit.path }) }}>Details</Button> : null}
        {focusedHit ? <Button plain key="list-del" hotkey="d" onPress={() => { void go($, { screen: 'delete', path: focusedHit.path, back: 'list' }) }}>Delete</Button> : null}
        {focusedHit ? <Button plain key="list-pin" hotkey="p" onPress={pinFocused(focusedHit)}>{focusedHit.pinned ? 'Unpin' : 'Pin'}</Button> : null}
        {focusedHit?.pinned ? <Button plain key="pin-up" hotkey="k" onPress={shiftPinned(focusedHit, -1)}>Up</Button> : null}
        {focusedHit?.pinned ? <Button plain key="pin-down" hotkey="j" onPress={shiftPinned(focusedHit, 1)}>Down</Button> : null}
      </Box>
      {compact ? null : <Text key="hint" {...LOOK.hint} wrap="truncate-end">{String(hits.length) + '/' + String(all.length) + (errors > 0 ? ' (' + String(errors) + ' skipped)' : '') + (notice ? '  ' + notice : '') + '  Esc close  Enter use  Tab move  on a row: 0-9 pick, o details, d delete, p pin, k/j move pinned'}</Text>}
    </Box>
  ))
}

async function renderDetail($: EngineInterface, e: PaneEvent, path: string, limit: number | null): Promise<Drawn> {
  const { Box, Text, Button } = $.ui.resolve(e)
  const s = await byPath($, path)
  if (!s) return drawn(null, gone($, e, 'This snippet'))
  const names = placeholdersOf(s.body)
  const back = () => { void backToRow($, s.path) }
  const error = (await $.state.get(formErrorRef)).value ?? ''
  const lib = await getLibrary($)
  const root = s.source === 'project' ? lib?.roots.project : lib?.roots.global
  const startMove = () => {
    void (async () => {
      await $.state.set(moveRef, { source: s.source, folder: '' })
      await go($, { screen: 'move', path: s.path })
    })()
  }
  const pin = () => {
    void (async () => {
      const err = await togglePin($, s)
      await $.state.set(formErrorRef, err)
      await claimKeys($, 'pin')
    })()
  }
  const cols = Math.max(20, e.props.bodyColumns)
  const metaText = metaLine(s) + (s.pinned ? ' | pinned' : '') + (s.tags.length ? ' | ' + s.tags.join(', ') : '')
  const varsText = names.length > 0 ? 'Placeholders: ' + names.map(p => (p.default ? p.name + '=' + p.default : p.name)).join(', ') : ''
  const bodyLines = s.body.split('\n')
  const everySnippet = lib?.all ?? []
  const isTwin = replacesGlobal(s, everySnippet)
  const mode = effectiveMode(s, everySnippet, s.mode)
  const useLabels = [`[ ${modeLabel(mode)} ]`, ...(isTwin ? [] : [`a: ${modeLabel(otherMode(mode))} instead`])]
  const manageLabels = ['e: Edit body in prompt', 'i: Edit info', 'u: Duplicate', 'm: Move', s.pinned ? 'p: Unpin' : 'p: Pin', 'd: Delete', 'b: Back']
  const actionRows = wrappedRows(useLabels, cols, 2) + wrappedRows(manageLabels, cols, 2)
  const fullRows = textRows(s.title, cols) + (s.desc ? textRows(s.desc, cols) : 0) + 2 + (isTwin ? 1 : 0) + (varsText ? textRows(varsText, cols) : 0) + 2 + textRows(s.body, cols) + actionRows + (error ? textRows(error, cols) : 0)
  const tight = limit !== null && fullRows > limit
  const show = { title: true, desc: Boolean(s.desc), meta: true, path: true, vars: Boolean(varsText), margins: true }
  const headRows = () => (show.title ? 1 : 0) + (show.desc ? 1 : 0) + (show.meta ? 1 : 0) + (show.path ? 1 : 0) + (isTwin ? 1 : 0) + (show.vars ? 1 : 0) + (show.margins ? 2 : 0) + actionRows + (error ? 1 : 0)
  let shownBody = bodyLines
  let hidden = 0
  if (tight && limit !== null) {
    const wanted = Math.min(bodyLines.length, DETAIL_MIN_BODY)
    for (const drop of ['margins', 'path', 'vars', 'desc', 'meta', 'title'] as const) {
      if (limit - headRows() >= (drop === 'meta' || drop === 'title' ? 0 : wanted)) break
      show[drop] = false
    }
    const room = Math.max(0, limit - headRows())
    if (room < bodyLines.length) {
      shownBody = bodyLines.slice(0, Math.max(0, room - 1))
      hidden = bodyLines.length - shownBody.length
    }
  }
  const lineWrap = tight ? 'truncate-end' : 'wrap'
  const rows = tight ? headRows() + shownBody.length + (hidden > 0 && limit !== null && limit - headRows() > 0 ? 1 : 0) : fullRows
  return drawn(rows, (
    <Box flexDirection="column">
      {show.title ? <Text key="title" {...LOOK.title} wrap={lineWrap}>{s.title}</Text> : null}
      {show.desc ? <Text key="desc" {...LOOK.meta} wrap={lineWrap}>{s.desc}</Text> : null}
      {show.meta ? <Text key="meta" {...LOOK.meta} wrap="truncate-end">{metaText}</Text> : null}
      {show.path ? <Text key="path" {...LOOK.meta} wrap="truncate-start">{s.path}</Text> : null}
      {isTwin ? <Text key="twin" {...LOOK.badge} wrap="truncate-end">{TWIN_NOTE}</Text> : null}
      {show.vars ? <Text key="vars" {...LOOK.meta} wrap={lineWrap}>{varsText}</Text> : null}
      <Box key="body" flexDirection="column" marginY={show.margins ? 1 : 0}>
        {shownBody.map((line, i) => <Text key={`b${i}`} wrap={lineWrap}>{line || ' '}</Text>)}
        {hidden > 0 && limit !== null && limit - headRows() > 0 ? <Text key="b-more" {...LOOK.meta} wrap="truncate-end">{`\u2026 ${String(hidden)} more line(s); e opens the whole body in the prompt`}</Text> : null}
      </Box>
      <Box key="use" flexDirection="row" flexWrap="wrap" columnGap={2}>
        <Button plain key="apply" variant="primary" autoFocus onPress={() => { void choose($, s.path) }}>{`[ ${modeLabel(mode)} ]`}</Button>
        {isTwin ? null : <Button plain key="apply-alt" hotkey="a" onPress={() => { void choose($, s.path, otherMode(mode)) }}>{`${modeLabel(otherMode(mode))} instead`}</Button>}
      </Box>
      <Box key="manage" flexDirection="row" flexWrap="wrap" columnGap={2}>
        <Button plain key="edit-body" hotkey="e" onPress={() => { void editBodyInPrompt($, s) }}>Edit body in prompt</Button>
        <Button plain key="edit-info" hotkey="i" onPress={() => { void startForm($, 'edit', s.path) }}>Edit info</Button>
        <Button plain key="dup" hotkey="u" onPress={() => { void startForm($, 'duplicate', s.path) }}>Duplicate</Button>
        <Button plain key="move" hotkey="m" onPress={startMove}>Move</Button>
        <Button plain key="pin" hotkey="p" onPress={pin}>{s.pinned ? 'Unpin' : 'Pin'}</Button>
        <Button plain key="del" hotkey="d" onPress={() => { void go($, { screen: 'delete', path: s.path, back: 'detail' }) }}>Delete</Button>
        <Button plain key="back" hotkey="b" role="dismiss" onPress={back}>Back</Button>
      </Box>
      {error ? <Text key="err" {...LOOK.error} wrap={tight ? 'truncate-end' : 'wrap'}>{error}</Text> : null}
    </Box>
  ))
}

async function renderFill($: EngineInterface, e: PaneEvent, path: string, wanted: SnippetMode): Promise<Drawn> {
  const { Box, Text, Button, Input } = $.ui.resolve(e)
  const s = await byPath($, path)
  const values = (await $.state.get(valuesRef)).value ?? {}
  if (!s) return drawn(null, gone($, e, 'This snippet'))
  const names = placeholdersOf(s.body)
  const mode = effectiveMode(s, (await getLibrary($))?.all ?? [], wanted)
  const applyLabel = modeLabel(mode).toLowerCase()
  const backView: View = { screen: 'detail', path }
  const goBack = () => { void go($, backView) }
  const apply = () => {
    void (async () => {
      const fresh = (await $.state.get(valuesRef)).value ?? {}
      await applyNow($, s, fresh, wanted)
    })()
  }
  const advance = (i: number) => () => {
    const next = names[i + 1]
    if (next) void $.ui.focus({ requestId: PANE, key: 'v:' + next.name })
    else apply()
  }
  return drawn(1 + names.length, (
    <Box flexDirection="column">
      <Box key="head" flexDirection="row" columnGap={2}>
        <Box key="h-box" flexGrow={1} flexShrink={1}>
          <Text key="h" {...LOOK.heading} wrap="truncate-end">{'Fill in: ' + s.title}</Text>
        </Box>
        <Button plain key="apply" variant="primary" onPress={apply}>{'[ ' + modeLabel(mode) + ' ]'}</Button>
        <Button plain key="back" role="dismiss" onPress={goBack}>[ Back ]</Button>
      </Box>
      {names.map((p, i) => <Input key={'v:' + p.name} label={p.name + ' '} autoFocus={i === 0 ? true : undefined} placeholder={p.default || p.name} value={valueOf(values, p.name)} submitLabel={i === names.length - 1 ? applyLabel : 'next'} onInput={(v: string) => { void setValue($, p.name, v) }} onSubmit={advance(i)} />)}
    </Box>
  ))
}


async function renderForm($: EngineInterface, e: PaneEvent, view: FormView, limit: number | null): Promise<Drawn> {
  const op = view.op
  const path = view.path
  const fromDraft = view.fromDraft === true
  const { Box, Text, Button, Input } = $.ui.resolve(e)
  const draft = (await $.state.get(draftRef)).value
  const error = (await $.state.get(formErrorRef)).value ?? ''
  const library = (await $.state.get(libraryRef)).value
  if (!draft) return drawn(null, gone($, e, 'The draft'))
  const set = (patch: Partial<Draft>) => { void patchDraft($, draft, patch, null) }
  const setTitle = (v: string) => {
    void patchDraft($, draft, { title: v }, op === 'edit' ? null : v)
  }
  const hasBodyField = op === 'new' && !fromDraft && !draft.body.includes('\n')
  const order = FIELDS.filter(k => k !== 'f:body' || hasBodyField)
  const nextFrom = (key: (typeof FIELDS)[number]) => () => {
    const next = order[order.indexOf(key) + 1]
    void $.ui.focus({ requestId: PANE, key: next ?? 'save' })
  }
  const cancelView: View = path ? { screen: 'detail', path } : { screen: 'list' }
  const cancel = () => { void go($, cancelView) }
  const save = (thenEditBody: boolean) => () => {
    void (async () => {
      const current = (await $.state.get(draftRef)).value ?? draft
      const r = await saveDraft($, op, path, current)
      if (!r.ok) {
        await $.state.set(formErrorRef, r.error)
        return
      }
      if (fromDraft) {
        await closePicker($)
        const isBack = await restoreHeld($, 'saved draft as snippet')
        const savedNote = 'snippets: saved as ' + r.saved.slug + ' (' + current.source + ')' + (isBack ? '; your draft is back in the prompt' : '')
        $.ui.toast(savedNote)
        return
      }
      if (thenEditBody) {
        await editBodyInPrompt($, r.saved)
        return
      }
      await go($, { screen: 'detail', path: r.saved.path })
    })()
  }
  const lines = draft.body ? draft.body.split('\n').length : 0
  const bodyInfo = 'Body (' + String(lines) + (lines === 1 ? ' line)' : ' lines)') + (fromDraft ? ':' : ', change it with Edit body in prompt:')
  const varNames = placeholdersOf(draft.body).map(p => p.name)
  const modeButton = '[ Mode: ' + draft.mode + ' ]'
  const saveToButton = '[ Save to: ' + draft.source + ' ]'
  const bodyLines = draft.body.split('\n').filter(l => l.trim() !== '').slice(0, 2)
  const cols = Math.max(20, e.props.bodyColumns - 1)
  const varsText = varNames.length > 0 ? 'Contains placeholders: ' + varNames.join(', ') : ''
  const errorRows = error ? textRows(error, cols) : 0
  const fullRows = 1 + 4 + (hasBodyField ? 1 : 1 + bodyLines.length) + (varsText ? 1 : 0) + 1 + errorRows
  const compact = limit !== null && limit < fullRows
  const rows = compact ? 1 + 2 + 1 + 1 + errorRows : fullRows
  const pair = (key: string, left: RenderElement, right: RenderElement) => (
    <Box key={key} flexDirection="row" columnGap={2}>
      <Box key={key + '-l'} width="50%" flexShrink={1} overflow="hidden">{left}</Box>
      <Box key={key + '-r'} width="50%" flexShrink={1} overflow="hidden">{right}</Box>
    </Box>
  )
  const titleField = <Input key="f:title" label="Title " autoFocus value={draft.title} placeholder="e.g. Summarize this PR" onInput={setTitle} onSubmit={nextFrom('f:title')} />
  const slugField = <Input key="f:slug" label="Slug  " value={draft.slug} placeholder={op === 'edit' ? 'required' : 'derived from the title'} onInput={v => set({ slug: v })} onSubmit={nextFrom('f:slug')} />
  const descField = <Input key="f:desc" label="Desc  " value={draft.desc} placeholder="one line, optional" onInput={v => set({ desc: v })} onSubmit={nextFrom('f:desc')} />
  const tagsField = <Input key="f:tags" label="Tags  " value={draft.tags} placeholder="comma separated" onInput={v => set({ tags: v })} onSubmit={nextFrom('f:tags')} />
  return drawn(rows, (
    <Box flexDirection="column">
      <Box key="head" flexDirection="row" columnGap={2}>
        <Box key="h-box" flexGrow={1} flexShrink={1}>
          <Text key="h" {...LOOK.heading} wrap="truncate-end">{fromDraft ? 'Save draft as snippet' : FORM_TITLE[op]}</Text>
        </Box>
        <Button plain key="save" variant="primary" onPress={save(false)}>[ Save ]</Button>
        {fromDraft ? null : <Button plain key="save-edit" onPress={save(true)}>[ Save and edit body in prompt ]</Button>}
        <Button plain key="cancel" role="dismiss" onPress={cancel}>[ Cancel ]</Button>
      </Box>
      {compact ? pair('f:row1', titleField, slugField) : titleField}
      {compact ? null : slugField}
      {compact ? pair('f:row2', descField, tagsField) : descField}
      {compact ? null : tagsField}
      {hasBodyField ? (
        <Input key="f:body" label="Body  " value={draft.body} placeholder="one line here, or Save and edit body in prompt" onInput={v => set({ body: v })} onSubmit={nextFrom('f:body')} />
      ) : (
        <Box key="f:body-box" flexDirection="column">
          <Text key="f:body-info" {...LOOK.meta}>{bodyInfo}</Text>
          {(compact ? [] : bodyLines).map((line, i) => <Text key={'f:bl' + String(i)} {...LOOK.meta} wrap="truncate-end">{'  ' + line}</Text>)}
        </Box>
      )}
      {varsText && !compact ? <Text key="f:vars" {...LOOK.meta} wrap="truncate-end">{varsText}</Text> : null}
      <Box key="selects" flexDirection="row" columnGap={2} flexWrap="wrap">
        <Button plain key="f:mode" onPress={() => set({ mode: draft.mode === 'fill' ? 'submit' : 'fill' })}>{modeButton}</Button>
        {op !== 'edit' && library?.roots.project ? (
          <Button plain key="f:source" onPress={() => set({ source: draft.source === 'project' ? 'global' : 'project' })}>{saveToButton}</Button>
        ) : null}
      </Box>
      {error ? <Text key="err" {...LOOK.error} wrap="wrap">{error}</Text> : null}
    </Box>
  ))
}

async function renderDelete($: EngineInterface, e: PaneEvent, path: string, back: 'list' | 'detail'): Promise<Drawn> {
  const { Box, Text, Button } = $.ui.resolve(e)
  const s = await byPath($, path)
  const error = (await $.state.get(formErrorRef)).value ?? ''
  if (!s) return drawn(null, gone($, e, 'This snippet'))
  const keep = async () => {
    if (back === 'detail') return go($, { screen: 'detail', path })
    await go($, { screen: 'list' })
    await claimKeys($, 'list-del')
  }
  const remove = () => {
    void (async () => {
      const err = await deleteSnippet($, path)
      if (err) {
        await $.state.set(formErrorRef, err)
        return
      }
      $.ui.toast(`snippets: deleted ${s.slug} (moved to .trash)`)
      await go($, { screen: 'list' })
    })()
  }
  const cols = Math.max(20, e.props.bodyColumns - 1)
  const note = 'The file moves to the .trash folder of its snippet root; /sn trash restores it.' + (s.source === 'project' ? ' A global snippet with the same slug, if any, shows again.' : '')
  const rows = 1 + 1 + textRows(note, cols) + (error ? textRows(error, cols) : 0)
  return drawn(rows, (
    <Box flexDirection="column">
      <Box key="head" flexDirection="row" columnGap={2}>
        <Box key="h-box" flexGrow={1} flexShrink={1}>
          <Text key="h" {...LOOK.heading} wrap="truncate-end">{`Delete "${s.title}"?`}</Text>
        </Box>
        <Button plain key="cancel" autoFocus hotkey="n" role="dismiss" onPress={() => { void keep() }}>No</Button>
        <Button plain key="confirm" hotkey="y" onPress={remove}>Yes, delete</Button>
      </Box>
      <Text key="path" {...LOOK.meta} wrap="truncate-start">{s.path}</Text>
      <Text key="note" {...LOOK.meta} wrap="wrap">{note}</Text>
      {error ? <Text key="err" {...LOOK.error} wrap="wrap">{error}</Text> : null}
    </Box>
  ))
}

async function renderMove($: EngineInterface, e: PaneEvent, path: string): Promise<Drawn> {
  const { Box, Text, Button, Input } = $.ui.resolve(e)
  const s = await byPath($, path)
  const target = (await $.state.get(moveRef)).value
  const error = (await $.state.get(formErrorRef)).value ?? ''
  const lib = await getLibrary($)
  if (!s || !target) return drawn(null, gone($, e, 'This snippet'))
  const root = target.source === 'project' ? lib?.roots.project : lib?.roots.global
  const folder = cleanFolder(target.folder)
  const name = s.path.slice(s.path.lastIndexOf('/') + 1)
  const preview = root && folder !== null ? joinPath(root, folder, name) : ''
  const sourceRoot = s.source === 'project' ? lib?.roots.project : lib?.roots.global
  const here = sourceRoot ? folderOf(sourceRoot, s.path) : ''
  const patch = (next: Partial<MoveTarget>) => {
    void (async () => {
      await $.state.set(formErrorRef, '')
      await $.state.set(moveRef, { ...target, ...next })
    })()
  }
  const cancel = () => { void go($, { screen: 'detail', path }) }
  const submit = () => {
    void (async () => {
      const current = (await $.state.get(moveRef)).value ?? target
      const r = await moveSnippet($, path, current)
      if (!r.ok) {
        await $.state.set(formErrorRef, r.error)
        return
      }
      await go($, { screen: 'detail', path: r.saved.path })
      await claimKeys($, 'apply')
    })()
  }
  const toLabel = '[ To: ' + target.source + ' ]'
  const cols = Math.max(20, e.props.bodyColumns - 1)
  const rows = 1 + 1 + (lib?.roots.project ? 1 : 0) + 1 + (error ? textRows(error, cols) : 1)
  return drawn(rows, (
    <Box flexDirection="column">
      <Box key="head" flexDirection="row" columnGap={2}>
        <Box key="h-box" flexGrow={1} flexShrink={1}>
          <Text key="h" {...LOOK.heading} wrap="truncate-end">{'Move "' + s.title + '"'}</Text>
        </Box>
        <Button plain key="m:save" variant="primary" onPress={submit}>[ Move ]</Button>
        <Button plain key="cancel" role="dismiss" onPress={cancel}>[ Cancel ]</Button>
      </Box>
      <Text key="from" {...LOOK.meta} wrap="truncate-start">{'From ' + s.path + (here ? '  (folder ' + here + ')' : '')}</Text>
      {lib?.roots.project ? <Button plain key="m:source" onPress={() => patch({ source: target.source === 'project' ? 'global' : 'project' })}>{toLabel}</Button> : null}
      <Input key="m:folder" label="Folder " autoFocus value={target.folder} placeholder="(top level), or a/b" submitLabel="move" onInput={(v: string) => patch({ folder: v })} onSubmit={submit} />
      {error ? <Text key="err" {...LOOK.error} wrap="wrap">{error}</Text> : <Text key="to" {...LOOK.meta} wrap="truncate-start">{preview ? 'To ' + preview : FOLDER_RULE}</Text>}
    </Box>
  ))
}

async function renderTrash($: EngineInterface, e: PaneEvent, limit: number | null): Promise<Drawn> {
  const { Box, Text, Button } = $.ui.resolve(e)
  const items = (await $.state.get(trashRef)).value ?? []
  const error = (await $.state.get(formErrorRef)).value ?? ''
  const notice = (await $.state.get(noticeRef)).value ?? ''
  const page = (await $.state.get(trashPageRef)).value ?? 0
  const cols = Math.max(20, e.props.bodyColumns - 1)
  const chrome = 1 + (error ? 1 : 0) + 2
  const perPage = Math.max(1, Math.min(TRASH_SHOWN, limit === null ? TRASH_SHOWN : limit - chrome))
  const pages = Math.max(1, Math.ceil(items.length / perPage))
  const current = Math.min(page, pages - 1)
  const shown = items.slice(current * perPage, current * perPage + perPage)
  const turn = (delta: number) => () => {
    void (async () => {
      const cur = (await $.state.get(trashPageRef)).value ?? 0
      await $.state.set(trashPageRef, Math.max(0, Math.min(pages - 1, cur + delta)))
    })()
  }
  const back = () => { void go($, { screen: 'list' }) }
  const restore = (item: TrashItem) => () => {
    void (async () => {
      const err = await restoreTrash($, item)
      await $.state.set(formErrorRef, err)
      await $.state.set(noticeRef, err ? '' : 'restored ' + item.slug)
      await claimKeys($, firstTrashKey((await $.state.get(trashRef)).value ?? []))
    })()
  }
  const more = pages > 1 ? ', newest first, page ' + String(current + 1) + '/' + String(pages) : ''
  return drawn(1 + Math.max(1, shown.length) + (error ? 1 : 0) + 2, (
    <Box flexDirection="column">
      <Text key="h" {...LOOK.heading} wrap="truncate-end">{'Trash: ' + String(items.length) + ' file(s)' + more}</Text>
      {items.length === 0 ? <Text key="empty" {...LOOK.meta}>Nothing in the .trash folders.</Text> : null}
      {shown.map(item => (
        <Box key={'row-' + item.path} flexDirection="row" columnGap={2}>
          <Box key={'tt-' + item.path} flexGrow={1}>
            <Button key={'t:' + item.path} plain onPress={restore(item)}>{BULLET + fit(item.title, Math.max(8, cols - 40))}</Button>
          </Box>
          <Text key={'ts-' + item.path} {...LOOK.accent}>{fit(item.slug, 20)}</Text>
          <Text key={'td-' + item.path} {...LOOK.meta}>{new Date(item.mtimeMs).toISOString().slice(0, 10)}</Text>
          <Text key={'tb-' + item.path} {...LOOK.badge}>{item.source === 'project' ? 'P' : 'G'}</Text>
        </Box>
      ))}
      {error ? <Text key="err" {...LOOK.error} wrap="truncate-end">{error}</Text> : null}
      <Box key="acts" flexDirection="row" gap={2} marginTop={1}>
        <Button plain key="trash-back" role="dismiss" onPress={back}>[ Back ]</Button>
        {current > 0 ? <Button plain key="trash-prev" onPress={turn(-1)}>[ Prev ]</Button> : null}
        {current < pages - 1 ? <Button plain key="trash-next" onPress={turn(1)}>[ Next ]</Button> : null}
        <Text key="hint" {...LOOK.hint} wrap="truncate-end">{(notice ? notice + '  ' : '') + 'Enter restores to its snippet folder  Esc close'}</Text>
      </Box>
    </Box>
  ))
}

async function runDirect($: EngineInterface, slug: string): Promise<{ text?: string }> {
  const lib = (await getLibrary($)) ?? (await reload($))
  const s = lib.snippets.find(x => x.slug === slug)
  if (!s) return openPicker($, { screen: 'list' }, slug)
  if (placeholdersOf(s.body).length > 0) {
    const opened = await openPicker($, { screen: 'list' }, '')
    await choose($, s.path)
    return opened
  }
  if (effectiveMode(s, lib.all, s.mode) === 'submit') {
    $.clock.after(0, () => { void sendAfterCommand($, s.path) })
    return {}
  }
  await choose($, s.path)
  return {}
}

async function sendAfterCommand($: EngineInterface, path: string): Promise<void> {
  try {
    await choose($, path)
  } catch (err: unknown) {
    const reason = reasonOf(err)
    $.ui.log('direct: not applied: ' + reason, { to: 'debug' })
    $.ui.toast('snippets: not applied (' + reason + ')')
  }
}

async function runCommand($: EngineInterface, args: string): Promise<{ text?: string }> {
  const [verb = '', ...rest] = args.split(/\s+/)
  switch (verb.toLowerCase()) {
    case 'reload': {
      const library = await reload($)
      const skipped = library.errors.length > 0 ? `, ${library.errors.length} skipped (see /sn doctor)` : ''
      return { text: `snippets: ${library.snippets.length} snippet(s) loaded${skipped}` }
    }
    case 'list': {
      const library = (await getLibrary($)) ?? (await reload($))
      const rows = (library?.snippets ?? []).map(s => s.slug + ' - ' + s.title + (s.source === 'project' ? ' [project]' : ''))
      return { text: rows.length > 0 ? rows.join('\n') : 'snippets: no snippets yet. /sn new creates one.' }
    }
    case 'doctor': {
      const library = (await getLibrary($)) ?? (await reload($))
      const lines = [
        `global dir: ${library?.roots.global ?? '?'}`,
        `project dir: ${library?.roots.project ?? '(none)'}`,
        `snippets: ${library?.snippets.length ?? 0}`,
        ...(library?.errors ?? []).map(err => `skipped ${err.path}: ${err.reason}`),
        ...(library?.duplicates ?? []).map(d => `duplicate slug ${d}`),
      ]
      if ((library?.errors.length ?? 0) === 0 && (library?.duplicates.length ?? 0) === 0) lines.push('no problems found')
      return { text: lines.join('\n') }
    }
    case 'rows': {
      const want = rest[0]
      if (!want) return { text: 'snippets: ' + (await readPageSize($)) + ' results per page; /sn rows <n> sets ' + PAGE_SIZE.min + ' to ' + PAGE_SIZE.max }
      const n = pageSizeOf(want)
      if (String(n) !== want) return { text: 'snippets: rows must be a whole number from ' + PAGE_SIZE.min + ' to ' + PAGE_SIZE.max }
      const isSaved = await saveStored($, [[PAGE_SIZE_KEY, n]])
      await $.state.set(pageSizeRef, n)
      await $.state.set(pageRef, 0)
      return { text: 'snippets: ' + n + ' results per page' + (isSaved ? '' : ', for this session only: the setting could not be saved') }
    }
    case 'help':
      return { text: HELP }
    case 'cancel':
      return { text: await cancelEdit($) }
    case 'trash':
      await $.state.set(heldRef, null)
      return openTrash($)
    case 'new': {
      const opened = await openPicker($, { screen: 'list' }, '')
      await startForm($, 'new', null, { slug: rest[0] })
      return opened
    }
    default:
      await $.state.set(heldRef, null)
      if (rest.length === 0 && verb.length > 1 && verb.endsWith(DIRECT)) return runDirect($, verb.slice(0, -1))
      return openPicker($, { screen: 'list' }, args)
  }
}

export const register: Register = (on, options) => {
  registeredOptions = options ?? {}
  unsaved.clear()
  on('session.start', async ($, e, next) => {
    await $.state.set(pendingCursorRef, null)
    await keepOpenEdit($)
    await $.command.register({ name: 'snippets', description: 'Pick, fill and manage saved prompt snippets (short: /sn)', argumentHint: '[query | slug! | new | trash | cancel | reload | rows | list | doctor | help]' })
    await $.command.register({ name: 'sn', description: 'Snippets picker (same as /snippets)', argumentHint: '[query | slug! | new | trash | cancel | reload | rows | list | doctor | help]' })
    const library = await reload($)
    await noteSkipped($, library.errors)
    await keepHeldDraft($)
    return next(e)
  })

  on('command.run', { command: 'sn' }, async ($, e) => runCommand($, e.args.trim()))
  on('command.run', { command: 'snippets' }, async ($, e) => runCommand($, e.args.trim()))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    if (e.surface === 'mobile') {
      const { Text } = $.ui.resolve(e)
      return <Text>Snippets needs a keyboard surface; open it in the terminal or desktop app.</Text>
    }
    return renderPane($, e)
  })

  on('ui.render', { component: 'PromptHint' }, async ($, e, next) => {
    isShellPrompt = (e.props as { isShellMode?: boolean }).isShellMode === true
    return next(e)
  })

  on('ui.close', async ($, e, next) => {
    const r = await next(e)
    if (e.id === PANE) await restoreHeld($, `close by ${e.origin.kind}`)
    return r
  })

  on('ui.focus', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    const key = e.element ?? ''
    if (key.startsWith('r:')) {
      const { value: view } = await $.state.get(viewRef)
      if (!view || view.screen === 'list') await $.state.set(focusedRef, rowPath(key))
    }
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    await $.state.set(savedEchoRef, null)
    // DECISION: a submit that carries the body of an edit just ended by a clear is saved, not sent, because the first Enter of a session waits for SessionStart hooks longer than CLEAR_GRACE_MS.
    if (e.origin.kind === 'composer') await reopenForLateEnter($, e.text)
    const { value: holding } = await $.state.get(heldRef)
    if (holding && e.origin.kind === 'composer' && !e.text.trimStart().startsWith('/')) {
      $.ui.log('trigger: blocked a composer submit while a draft is held', { to: 'debug' })
      return { drop: 'snippets: the picker is holding your draft; finish there, or press Esc in the picker to get the draft back. Nothing was sent.' }
    }
    const { value: editing } = await $.state.get(bodyEditRef)
    if (editing?.paused && e.origin.kind === 'composer' && !e.text.trimStart().startsWith('/')) {
      await endBodyEdit($)
      if (editing.draft) $.ui.toast(stoppedNote(editing.title, true))
      return next(e)
    }
    if (!editing || e.origin.kind !== 'composer' || e.text.trimStart().startsWith('/')) return next(e)
    const s = (await getLibrary($))?.all.find(x => x.path === editing.path)
    if (!s) {
      await endBodyEdit($)
      const keptNote = editing.draft ? ' ' + KEPT_DRAFT_NOTE : ''
      return { drop: `snippets: "${editing.title}" is gone (${editing.path}); your text was not sent. Run /sn reload, or press Enter again to send it.${keptNote}` }
    }
    await $.state.set(bodyEditRef, { ...editing, seq: editing.seq + 1 })
    const r = await saveDraft($, 'edit', s.path, { ...draftFrom(s, 'edit'), body: e.text })
    if (!r.ok) return { drop: `snippets: not saved: ${r.error}. Your text was not sent; /sn cancel stops editing.` }
    await endBodyEdit($, true)
    await $.state.set(savedEchoRef, { body: e.text, ...(editing.draft ? { draft: editing.draft } : {}) })
    let draftNote = ''
    if (editing.draft) {
      const filled = await fillDraft($, editing.draft)
      if (filled.isFilled) await $.state.set(endedEditRef, null)
      draftNote = ' ' + (filled.isFilled ? 'Your draft is back in the prompt.' : draftRefusalNote(filled.refusal))
    } else {
      await $.prompt.fill({ text: '', mode: 'replace' })
    }
    return { drop: `snippets: saved the body of "${r.saved.title}" (${r.saved.path}); nothing was sent to Claude.${draftNote}` }
  }).catch(async ($, e, next) => {
    if (next.called || e.origin.kind !== 'composer' || e.text.trimStart().startsWith('/')) return next(e)
    const editing = await $.state.get(bodyEditRef).then(r => r.value, () => true)
    const held = await $.state.get(heldRef).then(r => r.value, () => true)
    if (!editing && !held) return next(e)
    return { drop: `snippets: could not save or hold this text (${next.error.kind}); it was not sent. Press Enter to try again, or /sn cancel to stop editing.` }
  })

  on('prompt.edit', async ($, e, next) => {
    const isTrigger = e.inputText === TRIGGER.slice(-1) && e.start === e.end && e.start >= TRIGGER.length - 1 && e.text.slice(e.start - (TRIGGER.length - 1), e.start) === TRIGGER.slice(0, -1)
    if (isTrigger && !isShellPrompt) {
      const { value: editing } = await $.state.get(bodyEditRef)
      if (!editing) {
        const cut = e.start - (TRIGGER.length - 1)
        await $.state.set(pendingCursorRef, null)
        await $.state.set(heldRef, { text: e.text.slice(0, cut) + e.text.slice(e.end), cursor: cut })
        const opened = await openPicker($, { screen: 'list' }, '')
        $.ui.log(`trigger: held ${cut}/${e.text.length}, first open ${opened.text ?? 'placed'}`, { to: 'debug' })
        $.clock.after(0, () => { void focusFromTrigger($) })
        return { text: '', cursor: 0 }
      }
    }
    const pending = await $.state.get(pendingCursorRef)
    if (pending.value) {
      const claimed = await $.state.set(pendingCursorRef, null, { ifVersion: pending.version })
      const redirected = claimed.isSet ? redirectEdit(pending.value, e) : undefined
      if (redirected) return { text: redirected.text, cursor: redirected.cursor }
    }
    const result = await next(e)
    await dropLateEnter($, result.text)
    const { value: editing } = await $.state.get(bodyEditRef)
    if (!editing || editing.paused) return result
    if (result.text === '') {
      await endBodyEdit($)
      if (editing.draft) $.ui.toast(stoppedNote(editing.title, true))
      return result
    }
    if (result.text !== editing.text) await $.state.set(bodyEditRef, { ...editing, text: result.text })
    return { ...result, decorations: [...(result.decorations ?? []), bodyEditHint(editing.title, result.text)] }
  })

  on('prompt.change', async ($, e, next) => {
    const change = e as unknown as PromptChangeLike
    if (change.origin.kind === 'plugin' && change.origin.name === PLUGIN_NAME) return next(e)
    await $.state.set(pendingCursorRef, null)
    await dropLateEnter($, change.text)
    const { value: echo } = change.origin.kind === 'engine' ? await $.state.get(savedEchoRef) : { value: null }
    if (echo) {
      const { body, draft } = echo
      await $.state.set(savedEchoRef, null)
      const kept = withoutSavedBody(change.text, body)
      if (kept !== null) {
        const passed = await next(e)
        await $.prompt.fill({ text: kept, mode: 'replace', cursor: draft?.text === kept ? draft.cursor : kept.length })
        return passed
      }
    }
    const { value: editing } = await $.state.get(bodyEditRef)
    if (!editing) return next(e)
    if (change.text === '' || change.origin.kind === 'clear') {
      // DECISION: a clear ends a body edit after CLEAR_GRACE_MS, not at once, because the Enter that saves raises this clear before prompt.submit runs.
      $.clock.after(CLEAR_GRACE_MS, () => { void endAfterClear($, editing.path, editing.seq) })
    } else if ((change.origin.kind === 'history' || change.origin.kind === 'undo') && editing.paused && change.text === editing.text) {
      await $.state.set(bodyEditRef, { ...editing, paused: false })
      $.ui.status(editingStatus(editing.title))
      $.clock.after(0, () => { void repaintHint($) })
    } else if (change.origin.kind === 'history' && !editing.paused) {
      await $.state.set(bodyEditRef, { ...editing, paused: true })
      $.ui.status(pausedStatus(editing.title))
      $.ui.toast(`snippets: paused editing "${editing.title}"; Enter sends this prompt to Claude. Come back to your edited text to resume.`)
    } else if (change.origin.kind !== 'history' && !editing.paused && change.text !== editing.text) {
      await $.state.set(bodyEditRef, { ...editing, text: change.text })
    }
    return next(e)
  })
}
