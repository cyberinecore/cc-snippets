import { describe, expect, mock, test } from 'claude-code/testing'
import type { On, PromptEditInput, PromptEditResult, RenderInput, UiPane } from 'claude-code'
import type { TestBody } from 'claude-code/testing'

const PLUGIN = 'cyberine-snippets'
const PANE = 'snippets'
const ROOT = '/snip'

const FIXTURES: Record<string, string> = {
  [`${ROOT}/review-diff.md`]: '---\ntitle: Review current diff\ndesc: Merge blockers only, file:line\ntags: [review, git]\n---\nReview the diff against {{base:main}} and report only merge blockers for {{scope}}.{{cursor}}\n',
  [`${ROOT}/multi-line.md`]: '---\ntitle: Plan before coding\ntags: [plan]\n---\nBefore writing code:\n1. Restate the goal.\n2. List the files.\n',
  [`${ROOT}/sub/write-tests.md`]: '---\ntitle: Write tests\ntags:\n  - test\nmode: submit\n---\nWrite failing tests first.\n',
  [`${ROOT}/broken.md`]: '---\ndesc: no title here\n---\nbody\n',
}

type World = { files: Map<string, { text: string; mtimeMs: number }>; links: Map<string, string>; reads: string[]; failWrites: boolean; fills: string[]; cursors: Array<number | undefined>; honorCursor: boolean; decorations: unknown[]; submits: string[]; box: { text: string; cursor: number }; opens: number; focuses: string[]; refusal: string | null; toasts: string[]; statuses: Array<string | undefined>; store: Map<string, unknown>; failStore: boolean; failRemove: boolean; failSubmit: boolean; programs: string[]; isCommandRunning: boolean; dropSubmit: string | null; paints: Array<{ text?: string; decorations: unknown[] }>; toastOptions: Array<{ place?: string; key?: string }> }

function world(on: On, options: { isPlaced?: boolean; env?: Record<string, string>; project?: string } = {}): World {
  const w: World = { files: new Map(), links: new Map(), reads: [], failWrites: false, fills: [], cursors: [], honorCursor: true, decorations: [], submits: [], box: { text: '', cursor: 0 }, opens: 0, focuses: [], refusal: null, toasts: [], statuses: [], store: new Map(), failStore: false, failRemove: false, failSubmit: false, programs: [], isCommandRunning: false, dropSubmit: null, paints: [], toastOptions: [] }
  let tick = 1
  for (const [p, text] of Object.entries(FIXTURES)) w.files.set(p, { text, mtimeMs: tick++ })
  const isDir = (p: string) => p === '/' || [...w.files.keys()].some(f => f.startsWith(`${p}/`))
  mock.env(on, options.env ?? { HOME: '/home/test', CYBERINE_SNIPPETS_DIR: ROOT })
  on('store.get', async ($, e) => ({ value: w.store.get(e.key) }))
  on('store.set', async ($, e) => {
    if (w.failStore) return { deny: 'the store lock was not free in time' }
    w.store.set(e.key, JSON.parse(JSON.stringify(e.value)) as unknown)
    return { value: undefined }
  })
  const realOf = (p: string) => {
    for (const [link, target] of w.links) if (p === link || p.startsWith(`${link}/`)) return target + p.slice(link.length)
    return p
  }
  on('fs.exists', async ($, e) => ({ value: w.files.has(realOf(e.path)) || isDir(realOf(e.path)) }))
  on('fs.list', async ($, e) => {
    const at = realOf(e.path)
    const names = new Map<string, 'file' | 'dir'>()
    for (const f of w.files.keys()) {
      if (!f.startsWith(`${at}/`)) continue
      const [head = '', ...rest] = f.slice(at.length + 1).split('/')
      names.set(head, rest.length > 0 ? 'dir' : 'file')
    }
    return { value: [...names].map(([name, kind]) => ({ name, kind, size: 0, mtimeMs: kind === 'file' ? (w.files.get(`${at}/${name}`)?.mtimeMs ?? 0) : 0, isLink: false })) }
  })
  on('fs.read', async ($, e) => {
    w.reads.push(e.path)
    const f = w.files.get(realOf(e.path))
    return f ? { value: f.text } : { deny: `ENOENT ${e.path}` }
  })
  on('fs.stat', async ($, e) => {
    const real = realOf(e.path)
    const f = w.files.get(real)
    const isLink = w.links.has(e.path)
    if (!f && !isDir(real) && !isLink) return { deny: `ENOENT ${e.path}` }
    const at = e.resolve ? { realPath: real } : {}
    return { value: { kind: f ? 'file' as const : 'dir' as const, size: f?.text.length ?? 0, mtimeMs: f?.mtimeMs ?? 0, isLink, ...at } }
  })
  on('fs.write', async ($, e) => {
    if (w.failWrites) return { deny: `EACCES ${e.path}` }
    w.files.set(realOf(e.path), { text: e.text, mtimeMs: tick++ })
    return { value: undefined }
  })
  on('fs.remove', async ($, e) => {
    if (w.failRemove || !w.files.has(e.path)) return { deny: `ENOENT ${e.path}` }
    w.files.delete(e.path)
    return { value: undefined }
  })
  on('process.run', async ($, e) => {
    w.programs.push(e.argv.join(' '))
    return { deny: 'the plugin runs no program' }
  })
  on('session.repo', async () => ({ value: null }))
  on('session.root', async () => ({ value: options.project ?? '' }))
  on('ui.open', async () => {
    w.opens++
    return { value: options.isPlaced === false ? { isPlaced: false as const, reason: 'narrow terminal' } : { isPlaced: true as const } }
  })
  on('ui.close', async () => ({ value: undefined }))
  on('ui.focus', async ($, e) => {
    const target = 'key' in e && typeof e.key === 'string' ? e.key : e.element
    if (target) w.focuses.push(target)
    return {}
  })
  on('ui.status', async ($, e) => { w.statuses.push(e.text); return { value: undefined } })
  on('ui.log', async () => ({ value: undefined }))
  on('ui.toast', async ($, e) => { if (e.text !== undefined) w.toasts.push(e.text); w.toastOptions.push({ place: e.place, key: e.key }); return { value: undefined } })
  on('prompt.read', async () => ({ value: { ...w.box } }))
  on('prompt.paint', async ($, e) => {
    const isPainted = e.text === w.box.text
    if (isPainted) w.paints.push({ text: e.text, decorations: [...e.decorations] })
    return { value: { isPainted, ...w.box } }
  })
  on('prompt.fill', async ($, e) => {
    w.fills.push(e.text)
    if (w.refusal) return { isFilled: false, text: w.box.text, cursor: w.box.cursor, refusal: w.refusal as 'no_composer' | 'dialog' | 'unanswered' }
    if (e.decorations) w.decorations.push(...e.decorations)
    w.cursors.push(e.cursor)
    const cursor = w.honorCursor && e.cursor !== undefined ? Math.min(e.cursor, e.text.length) : e.text.length
    w.box = { text: e.text, cursor }
    return { isFilled: true, text: e.text, cursor }
  })
  on('prompt.submit', async ($, e) => {
    if (w.isCommandRunning) return { drop: 'called from a command.run hook, it would wait on the turn this hook is holding' }
    if (w.failSubmit) throw new Error('the session is closing')
    if (w.dropSubmit !== null) return { drop: w.dropSubmit }
    w.submits.push(e.text)
    return { text: e.text }
  })
  return w
}

type EditCall = { edit: (e: PromptEditInput) => Promise<PromptEditResult> }
type ChangeCall = { change: (e: { text: string; cursor: number; origin: { kind: string; name?: string } }) => Promise<unknown> }
const editOf = (p: unknown) => (p as EditCall).edit
const changeOf = (p: unknown) => (p as ChangeCall).change
const stateOf = (on: On) => {
  const last = new Map<string, unknown>()
  on('state.set', async ($, e, next) => {
    if (e.plugin === PLUGIN) last.set(e.key, e.value)
    return next(e)
  })
  return last
}
const hasPromptChange = (p: unknown) => typeof (p as Partial<ChangeCall>).change === 'function'
const engineChange = (on: On) => on('prompt.change', async ($, e) => ({ text: (e as { text: string }).text }))

const sessionStarts = (on: On, panes: () => UiPane[] = () => []) => {
  on('session.start', async ($, e) => ({ cwd: e.cwd }))
  on('command.register', async ($, e) => ({ value: { command: e.name } }))
  on('ui.panes', async () => ({ value: panes() }))
}
const startSession = ($: Parameters<TestBody>[0]) => $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
const lastWrite = (w: World) => Math.max(...[...w.files.values()].map(f => f.mtimeMs))
const sendNow = (text: string) => ({ text, wait: false, turnId: 'turn-1', origin: { kind: 'composer' as const } })

const run = (args: string) => ({ command: 'sn', args, origin: { kind: 'composer' as const }, presentation: { isFullscreen: true, columns: 150 } })

const paneProps = (bodyColumns: number, placement: 'dock' | 'inline') => ({
  title: 'Snippets',
  isFocused: true,
  bodyColumns,
  placement,
  scroll: { offset: 0, bodyRows: 30 },
  view: {},
})

describe('picker', () => {
  for (const surface of ['terminal', 'desktop'] as const) {
    test(`lists snippets, skips the broken file, search narrows, Enter opens the form (${surface})`, async ($, on) => {
      world(on)
      const loaded = await $.command.run(run('reload'))
      expect(loaded.text).toMatch(/3 snippet\(s\) loaded, 1 skipped/)
      await $.command.run(run(''))
      const ui = await $.ui.mount({ plugin: PLUGIN, surface, component: 'Pane', requestId: PANE, props: paneProps(60, 'dock') })
      expect((await ui.find({ type: 'Text', text: /^\d+\/\d+/ }))?.text).toMatch(/^3\/3/)
      await ui.input({ key: 'q', text: 'review', kind: 'change' })
      expect((await ui.find({ type: 'Text', text: /^\d+\/\d+/ }))?.text).toMatch(/^1\/3/)
      await ui.input({ key: 'q', text: 'review' })
      expect(await ui.find({ key: 'v:base' })).toBeDefined()
      expect(await ui.find({ key: 'v:scope' })).toBeDefined()
      await ui.unmount()
    })

    test(`placeholders fill with defaults and typed values (${surface})`, async ($, on) => {
      const w = world(on)
      await $.command.run(run('review'))
      const ui = await $.ui.mount({ plugin: PLUGIN, surface, component: 'Pane', requestId: PANE, props: paneProps(120, 'inline') })
      await ui.press({ key: `r:${ROOT}/review-diff.md` })
      await ui.input({ key: 'v:scope', text: 'auth', kind: 'change' })
      await ui.press({ key: 'apply' })
      expect(w.fills).toEqual(['Review the diff against main and report only merge blockers for auth.'])
      await ui.unmount()
    })

    test(`a submit-mode snippet is sent, not filled (${surface})`, async ($, on) => {
      const w = world(on)
      await $.command.run(run('tests'))
      const ui = await $.ui.mount({ plugin: PLUGIN, surface, component: 'Pane', requestId: PANE, props: paneProps(60, 'dock') })
      await ui.press({ key: `r:${ROOT}/sub/write-tests.md` })
      expect(w.submits).toEqual(['Write failing tests first.'])
      expect(w.fills).toHaveLength(0)
      await ui.unmount()
    })
  }
})

describe('page size', () => {
  test('a desktop widget seat lays out like the dock, sized from its body rows', async ($, on) => {
    const w = world(on)
    for (let i = 0; i < 12; i++) w.files.set(`${ROOT}/extra-${i}.md`, { text: `---\ntitle: Extra ${i}\n---\nbody ${i}\n`, mtimeMs: 100 + i })
    await $.command.run(run(''))
    const resultRows = async (placement: 'dock' | 'widget') => {
      const props = { ...paneProps(60, 'dock'), placement, scroll: { offset: 0, bodyRows: 8 } }
      const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'desktop', component: 'Pane', requestId: PANE, props })
      const n = (await ui.findAll({ type: 'Button' })).filter(b => (b.key ?? '').startsWith('r:')).length
      await ui.unmount()
      return n
    }
    const docked = await resultRows('dock')
    expect(docked).toBeLessThan(10)
    expect(await resultRows('widget')).toBe(docked)
  })

  test('inline panes size pages from the requested rows, not the last drawn height', async ($, on) => {
    const w = world(on)
    for (let i = 0; i < 12; i++) w.files.set(`${ROOT}/extra-${i}.md`, { text: `---\ntitle: Extra ${i}\n---\nbody ${i}\n`, mtimeMs: 100 + i })
    await $.command.run(run(''))
    const tiny = { ...paneProps(60, 'inline'), scroll: { offset: 0, bodyRows: 3 } }
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: tiny })
    expect((await ui.findAll({ type: "Button" })).filter(b => (b.key ?? "").startsWith("r:"))).toHaveLength(10)
    await ui.unmount()
  })

  test('an inline pane the host draws shorter than the picker shrinks the page until it fits, so arrows move focus', async ($, on) => {
    const w = world(on)
    const clock = mock.clock(on)
    for (let i = 0; i < 12; i++) w.files.set(`${ROOT}/extra-${i}.md`, { text: `---\ntitle: Extra ${i}\n---\nbody ${i}\n`, mtimeMs: 100 + i })
    await $.command.run(run(''))
    const clamped = { ...paneProps(72, 'inline'), scroll: { offset: 0, bodyRows: 13 } }
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: clamped, viewport: { columns: 76, rows: 46 } })
    const resultRows = async () => (await ui.findAll({ type: 'Button' })).filter(b => (b.key ?? '').startsWith('r:')).length
    expect(await resultRows()).toBe(10)
    await ui.redraw()
    await clock.advance(1)
    await ui.redraw()
    expect(await resultRows()).toBe(5)
    expect(await ui.find({ key: 'new' })).toBeDefined()
    await ui.redraw({ ...clamped, scroll: { offset: 0, bodyRows: 20 } })
    await clock.advance(1)
    await ui.redraw({ ...clamped, scroll: { offset: 0, bodyRows: 20 } })
    expect(await resultRows()).toBe(10)
    await ui.unmount()
  })

  test('a frame that shrank to a short tree is not taken as the limit when the next tree is taller', async ($, on) => {
    const w = world(on)
    const clock = mock.clock(on)
    for (let i = 0; i < 12; i++) w.files.set(`${ROOT}/extra-${i}.md`, { text: `---\ntitle: Extra ${i}\n---\nbody ${i}\n`, mtimeMs: 100 + i })
    await $.command.run(run(''))
    const roomy = { ...paneProps(72, 'inline'), scroll: { offset: 0, bodyRows: 30 } }
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: roomy, viewport: { columns: 76, rows: 60 } })
    const resultRows = async () => (await ui.findAll({ type: 'Button' })).filter(b => (b.key ?? '').startsWith('r:')).length
    await ui.input({ key: 'q', text: 'zzzq', kind: 'change' })
    expect(await resultRows()).toBe(0)
    const shrunk = { ...roomy, scroll: { offset: 0, bodyRows: 5 } }
    await ui.redraw(shrunk)
    await ui.input({ key: 'q', text: '', kind: 'change' })
    await clock.advance(1)
    await ui.redraw(shrunk)
    expect(await resultRows()).toBe(10)
    await ui.unmount()
  })

  test('a short inline body keeps the list whole in compact form: no hint, paging in the tools row', async ($, on) => {
    const w = world(on)
    const clock = mock.clock(on)
    for (let i = 0; i < 12; i++) w.files.set(`${ROOT}/extra-${i}.md`, { text: `---\ntitle: Extra ${i}\n---\nbody ${i}\n`, mtimeMs: 100 + i })
    await $.command.run(run(''))
    const tiny = { ...paneProps(72, 'inline'), scroll: { offset: 0, bodyRows: 5 } }
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: tiny, viewport: { columns: 76, rows: 20 } })
    await ui.redraw()
    await clock.advance(1)
    await ui.redraw()
    const resultRows = (await ui.findAll({ type: 'Button' })).filter(b => (b.key ?? '').startsWith('r:')).length
    expect(resultRows).toBeGreaterThanOrEqual(1)
    expect(await ui.find({ key: 'hint' })).toBeUndefined()
    expect(await ui.find({ key: 'pager' })).toBeUndefined()
    expect(await ui.find({ key: 'next' })).toBeDefined()
    expect(await ui.find({ key: 'new' })).toBeDefined()
    await ui.unmount()
  })

  test('a short inline body that fits only one full-layout result takes the compact form to show more', async ($, on) => {
    const w = world(on)
    const clock = mock.clock(on)
    for (let i = 0; i < 12; i++) w.files.set(`${ROOT}/extra-${i}.md`, { text: `---\ntitle: Extra ${i}\n---\nbody ${i}\n`, mtimeMs: 100 + i })
    await $.command.run(run(''))
    const short = { ...paneProps(86, 'inline'), scroll: { offset: 0, bodyRows: 6 } }
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: short, viewport: { columns: 90, rows: 24 } })
    await ui.redraw()
    await clock.advance(1)
    await ui.redraw()
    const resultRows = (await ui.findAll({ type: 'Button' })).filter(b => (b.key ?? '').startsWith('r:')).length
    expect(resultRows).toBe(3)
    expect(await ui.find({ key: 'pager' })).toBeUndefined()
    expect(await ui.find({ key: 'next' })).toBeDefined()
    await ui.unmount()
  })

  test('details of a long snippet in a short inline body keep the title and actions and cut the body', async ($, on) => {
    const w = world(on)
    const clock = mock.clock(on)
    const body = Array.from({ length: 30 }, (_, i) => 'long line ' + String(i + 1)).join('\n')
    w.files.set(`${ROOT}/aaa-long.md`, { text: `---\ntitle: Aaa long body\n---\n${body}\n`, mtimeMs: 999 })
    await $.command.run(run('aaa'))
    const clamped = { ...paneProps(72, 'inline'), scroll: { offset: 0, bodyRows: 13 } }
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: clamped, viewport: { columns: 76, rows: 46 } })
    await ui.press({ key: 'details' })
    await ui.redraw()
    await clock.advance(1)
    await ui.redraw()
    const all = (await ui.findAll({ type: 'Text' })).map(t => t.text).join('\n')
    expect(all).toMatch(/Aaa long body/)
    expect(all).toMatch(/more line\(s\)/)
    expect(all).not.toMatch(/long line 30/)
    expect(await ui.find({ key: 'apply' })).toBeDefined()
    expect(await ui.find({ key: 'back' })).toBeDefined()
    await ui.unmount()
  })

  test('trash pages by the rows the pane has', async ($, on) => {
    const w = world(on)
    for (let i = 0; i < 12; i++) w.files.set(`${ROOT}/.trash/gone-${i}.20260101T00000${i}.md`, { text: `---\ntitle: Gone ${i}\n---\nx\n`, mtimeMs: 200 + i })
    await $.command.run(run('trash'))
    const short = { ...paneProps(80, 'dock'), scroll: { offset: 0, bodyRows: 8 } }
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: short })
    const rows = async () => (await ui.findAll({ type: 'Button' })).filter(b => (b.key ?? '').startsWith('t:')).length
    expect(await rows()).toBe(5)
    const shownText = async () => (await ui.findAll({ type: 'Text' })).map(t => t.text).join('\n')
    expect(await shownText()).toMatch(/page 1\/3/)
    await ui.press({ key: 'trash-next' })
    expect(await shownText()).toMatch(/page 2\/3/)
    expect(await ui.find({ key: 'trash-prev' })).toBeDefined()
    await ui.unmount()
  })

  test('/sn rows sets the results per page, refuses out-of-range values and survives a reload', async ($, on) => {
    const w = world(on)
    for (let i = 0; i < 20; i++) w.files.set(`${ROOT}/extra-${i}.md`, { text: `---\ntitle: Extra ${i}\n---\nbody ${i}\n`, mtimeMs: 100 + i })
    expect((await $.command.run(run('rows'))).text).toMatch(/10 results per page/)
    expect((await $.command.run(run('rows 2'))).text).toMatch(/whole number from 3 to 30/)
    expect((await $.command.run(run('rows 31'))).text).toMatch(/whole number from 3 to 30/)
    expect((await $.command.run(run('rows 12'))).text).toMatch(/12 results per page/)
    await $.command.run(run('reload'))
    await $.command.run(run(''))
    const tall = { ...paneProps(150, 'dock'), scroll: { offset: 0, bodyRows: 40 } }
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: tall })
    expect((await ui.findAll({ type: 'Button' })).filter(b => (b.key ?? '').startsWith('r:'))).toHaveLength(12)
    await ui.unmount()
  })
})

describe('layout', () => {
  test('rows show title, mode, slug and a source letter; the focused body previews below', async ($, on) => {
    world(on)
    await $.command.run(run('plan'))
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(70, 'dock') })
    const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
    expect(texts.some(t => t.trim() === 'multi-line')).toBe(true)
    expect(texts.some(t => t.trim() === 'G')).toBe(true)
    expect(texts.some(t => t.startsWith('fill'))).toBe(true)
    expect(texts).toContain('Before writing code:')
    await ui.unmount()
  })
})

describe('short docked pane', () => {
  test('with 8 body rows the list keeps at least 3 rows and the bottom row; the preview drops', async ($, on) => {
    const w = world(on)
    for (let i = 0; i < 12; i++) w.files.set(`${ROOT}/extra-${i}.md`, { text: `---\ntitle: Extra ${i}\n---\nbody ${i}\n`, mtimeMs: 100 + i })
    await $.command.run(run(''))
    const short = { ...paneProps(150, 'dock'), scroll: { offset: 0, bodyRows: 8 } }
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: short })
    const rows = (await ui.findAll({ type: 'Button' })).filter(b => (b.key ?? '').startsWith('r:'))
    expect(rows.length).toBeGreaterThanOrEqual(3)
    expect(await ui.find({ key: 'new' })).toBeDefined()
    expect((await ui.findAll({ type: 'Text' })).some(t => t.text.startsWith('\u2500'))).toBe(false)
    await ui.unmount()
  })
})

describe('long titles', () => {
  test('a long title is cut to its column and the slug keeps its full width', async ($, on) => {
    const w = world(on)
    w.files.set(`${ROOT}/long-title.md`, { text: '---\ntitle: Refactor the authentication module so access tokens refresh before they expire\n---\nb\n', mtimeMs: 500 })
    await $.command.run(run('long'))
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(60, 'dock') })
    const row = await ui.find({ key: `r:${ROOT}/long-title.md` })
    expect((row?.text ?? '').length).toBeLessThanOrEqual(60)
    expect(row?.text ?? '').toEndWith('\u2026')
    expect((await ui.findAll({ type: 'Text' })).some(t => t.text.trim() === 'long-title')).toBe(true)
    await ui.unmount()
  })
})

describe('manage', () => {
  test('new snippet is created as a file and opens in detail', async ($, on) => {
    const w = world(on)
    await $.command.run(run('new'))
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(60, 'dock') })
    await ui.input({ key: 'f:title', text: 'Hello world', kind: 'change' })
    await ui.input({ key: 'f:slug', text: 'hello', kind: 'change' })
    await ui.input({ key: 'f:tags', text: 'a, b', kind: 'change' })
    await ui.input({ key: 'f:body', text: 'Say hi to {{who:you}}', kind: 'change' })
    await ui.press({ key: 'save' })
    expect(w.files.get(`${ROOT}/hello.md`)?.text).toBe('---\ntitle: Hello world\ntags: [a, b]\n---\nSay hi to {{who:you}}\n')
    expect(await ui.find({ key: 'edit-info' })).toBeDefined()
    await ui.unmount()
  })

  test('a new snippet derives its slug from the title while the slug is untouched', async ($, on) => {
    const w = world(on)
    await $.command.run(run('new'))
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(60, 'dock') })
    await ui.input({ key: 'f:title', text: 'Summarize PR', kind: 'change' })
    expect((await ui.find({ key: 'f:slug' }))?.props.value).toBe('summarize-pr')
    await ui.input({ key: 'f:body', text: 'Summarize the PR.', kind: 'change' })
    await ui.press({ key: 'save' })
    expect(w.files.get(`${ROOT}/summarize-pr.md`)?.text).toBe('---\ntitle: Summarize PR\n---\nSummarize the PR.\n')
    await ui.unmount()
  })

  test('Edit info keeps the slug when the title changes', async ($, on) => {
    const w = world(on)
    await $.command.run(run('plan'))
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(60, 'dock') })
    await ui.press({ key: 'details' })
    await ui.press({ key: 'edit-info' })
    await ui.input({ key: 'f:title', text: 'Plan first', kind: 'change' })
    expect((await ui.find({ key: 'f:title' }))?.props.value).toBe('Plan first')
    expect((await ui.find({ key: 'f:slug' }))?.props.value).toBe('multi-line')
    await ui.press({ key: 'save' })
    expect(w.files.get(`${ROOT}/multi-line.md`)?.text).toMatch(/^---\ntitle: Plan first\n/)
    await ui.unmount()
  })

  test('a slug that already exists is refused, nothing is overwritten', async ($, on) => {
    const w = world(on)
    await $.command.run(run('new'))
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(60, 'dock') })
    await ui.input({ key: 'f:title', text: 'Clash', kind: 'change' })
    await ui.input({ key: 'f:slug', text: 'review-diff', kind: 'change' })
    await ui.press({ key: 'save' })
    expect((await ui.findAll({ type: 'Text' })).map(t => t.text).join('\n')).toMatch(/already exists/)
    expect(w.files.get(`${ROOT}/review-diff.md`)?.text).toBe(FIXTURES[`${ROOT}/review-diff.md`])
    await ui.unmount()
  })

  test('delete moves the file into .trash', async ($, on) => {
    const w = world(on)
    await $.command.run(run('plan'))
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(60, 'dock') })
    await ui.press({ key: 'details' })
    await ui.press({ key: 'del' })
    await ui.press({ key: 'confirm' })
    expect(w.files.has(`${ROOT}/multi-line.md`)).toBe(false)
    expect([...w.files.keys()].some(p => p.startsWith(`${ROOT}/.trash/multi-line.`))).toBe(true)
    await ui.unmount()
  })

  test('delete from the list asks yes or no and returns to the list', async ($, on) => {
    const w = world(on)
    await $.command.run(run('plan'))
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(60, 'dock') })
    await ui.press({ key: 'list-del' })
    await ui.press({ key: 'cancel' })
    expect(await ui.find({ key: 'q' })).toBeDefined()
    expect(w.files.has(`${ROOT}/multi-line.md`)).toBe(true)
    await ui.press({ key: 'list-del' })
    await ui.press({ key: 'confirm' })
    expect(w.files.has(`${ROOT}/multi-line.md`)).toBe(false)
    expect(await ui.find({ key: 'q' })).toBeDefined()
    await ui.unmount()
  })

  test('opening the picker after files changed on disk offers a reload', async ($, on) => {
    const w = world(on)
    await $.command.run(run(''))
    w.files.set(`${ROOT}/added.md`, { text: '---\ntitle: Added outside\n---\nhello\n', mtimeMs: 500 })
    w.files.delete(`${ROOT}/multi-line.md`)
    await $.command.run(run(''))
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(60, 'dock') })
    expect(await ui.find({ key: 'stale-reload' })).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /^\d+\/\d+/ }))?.text).toMatch(/^3\/3/)
    await ui.press({ key: 'stale-reload' })
    expect(await ui.find({ key: 'stale-reload' })).toBeUndefined()
    expect((await ui.find({ type: 'Text', text: /^\d+\/\d+/ }))?.text).toMatch(/reloaded 3/)
    expect((await ui.find({ type: 'Text', text: /^\d+\/\d+/ }))?.text).toMatch(/^3\/3/)
    expect(await ui.find({ key: `r:${ROOT}/added.md` })).toBeDefined()
    expect(await ui.find({ key: `r:${ROOT}/multi-line.md` })).toBeUndefined()
    await ui.unmount()
  })

  test('opening the picker with nothing changed on disk does not offer a reload', async ($, on) => {
    world(on)
    await $.command.run(run(''))
    await $.command.run(run(''))
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(60, 'dock') })
    expect(await ui.find({ key: 'stale-reload' })).toBeUndefined()
    expect(await ui.find({ key: 'reload' })).toBeDefined()
    await ui.unmount()
  })

  test('a .trash folder that is a link leading outside the snippet folder stops Delete', async ($, on) => {
    const w = world(on)
    w.links.set(`${ROOT}/.trash`, '/outside/trash')
    await $.command.run(run('plan'))
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(60, 'dock') })
    await ui.press({ key: 'details' })
    await ui.press({ key: 'del' })
    await ui.press({ key: 'confirm' })
    expect([...w.files.keys()].filter(p => p.startsWith('/outside'))).toEqual([])
    expect(w.files.get(`${ROOT}/multi-line.md`)?.text).toMatch(/Before writing code:/)
    await ui.unmount()
  })

  test('/sn trash does not read a .trash folder that is a link leading outside the snippet folder', async ($, on) => {
    const w = world(on)
    w.links.set(`${ROOT}/.trash`, '/outside/trash')
    w.files.set('/outside/trash/secret.2026-01-01T00-00-00-000Z.md', { text: '---\ntitle: Outside file\n---\nprivate\n', mtimeMs: 50 })
    await $.command.run(run('trash'))
    expect(w.reads.filter(p => p.includes('.trash'))).toEqual([])
  })

  test('a subfolder that is a link leading outside the snippet folder stops a save there', async ($, on) => {
    const w = world(on)
    w.links.set(`${ROOT}/sub`, '/outside/sub')
    w.files.set('/outside/sub/write-tests.md', w.files.get(`${ROOT}/sub/write-tests.md`)!)
    await $.command.run(run('reload'))
    await $.command.run(run('write'))
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(60, 'dock') })
    await ui.press({ key: 'details' })
    await ui.press({ key: 'pin' })
    expect(w.files.get('/outside/sub/write-tests.md')?.text).not.toMatch(/pin: true/)
    await ui.unmount()
  })

  test('a file changed on disk since loading is not overwritten by Edit info', async ($, on) => {
    const w = world(on)
    await $.command.run(run('plan'))
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(60, 'dock') })
    await ui.press({ key: 'details' })
    await ui.press({ key: 'edit-info' })
    w.files.set(`${ROOT}/multi-line.md`, { text: '---\ntitle: Changed elsewhere\n---\nnew\n', mtimeMs: 999 })
    await ui.input({ key: 'f:title', text: 'Mine', kind: 'change' })
    await ui.press({ key: 'save' })
    expect((await ui.findAll({ type: 'Text' })).map(t => t.text).join('\n')).toMatch(/changed on disk/)
    expect(w.files.get(`${ROOT}/multi-line.md`)?.text).toMatch(/Changed elsewhere/)
    await ui.unmount()
  })

  test('a body edit the prompt box refuses says so and starts no edit; a hook refusal reaches the plugin with no cause', async ($, on) => {
    const w = world(on)
    w.refusal = 'unanswered'
    await $.command.run(run('plan'))
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(60, 'dock') })
    await ui.press({ key: 'details' })
    await ui.press({ key: 'edit-body' })
    expect(w.toasts).toEqual(['snippets: the body was not inserted (the prompt box did not take it)'])
    const r = await $.prompt.submit({ text: 'a normal prompt', wait: false, origin: { kind: 'composer' } })
    expect(r.drop).toBeUndefined()
    await ui.unmount()
  })

  test('a send that fails is said in a toast and counts no use', async ($, on) => {
    const w = world(on)
    w.failSubmit = true
    await $.command.run(run('tests'))
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(60, 'dock') })
    await ui.press({ key: `r:${ROOT}/sub/write-tests.md` })
    expect(w.toasts).toHaveLength(1)
    expect(w.toasts[0]).toMatch(/^snippets: not applied \(/)
    expect(w.store.get('usage')).toBeUndefined()
    await ui.unmount()
  })

  for (const failRemove of [false, true]) {
    test(failRemove ? 'Delete does not claim success when the file cannot be removed' : 'Delete removes the file through the file API and runs no program', async ($, on) => {
      const w = world(on)
      w.failRemove = failRemove
      await $.command.run(run('plan'))
      const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(60, 'dock') })
      await ui.press({ key: 'details' })
      await ui.press({ key: 'del' })
      await ui.press({ key: 'confirm' })
      expect(w.files.has(`${ROOT}/multi-line.md`)).toBe(failRemove)
      expect(w.toasts.filter(t => t.includes('deleted'))).toHaveLength(failRemove ? 0 : 1)
      expect(w.programs).toEqual([])
      await ui.unmount()
    })
  }

  test('a snippet insert the prompt box refuses says it was not inserted', async ($, on) => {
    const w = world(on)
    w.refusal = 'dialog'
    await $.command.run(run('plan'))
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(60, 'dock') })
    await ui.press({ key: `r:${ROOT}/multi-line.md` })
    expect(w.toasts).toContain('snippets: the snippet was not inserted (the prompt box did not take the text)')
    await ui.unmount()
  })

  test('editing a body in the prompt and pressing Enter saves it instead of sending it', async ($, on) => {
    const w = world(on)
    await $.command.run(run('plan'))
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(60, 'dock') })
    await ui.press({ key: 'details' })
    await ui.press({ key: 'edit-body' })
    expect(w.fills[0]).toMatch(/^Before writing code:/)
    const r = await $.prompt.submit({ text: 'Rewritten body\nline 2', wait: false, origin: { kind: 'composer' } })
    expect(r.drop).toMatch(/saved the body of "Plan before coding"/)
    expect(w.submits).toHaveLength(0)
    expect(w.files.get(`${ROOT}/multi-line.md`)?.text).toBe('---\ntitle: Plan before coding\ntags: [plan]\n---\nRewritten body\nline 2\n')
    const after = await $.prompt.submit({ text: 'a normal prompt', wait: false, origin: { kind: 'composer' } })
    expect(after.drop).toBeUndefined()
    await ui.unmount()
  })

  const startBodyEdit = async ($: Parameters<TestBody>[0], w: World) => {
    await $.command.run(run('plan'))
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(60, 'dock') })
    await ui.press({ key: 'details' })
    await ui.press({ key: 'edit-body' })
    await ui.unmount()
    expect(w.fills[0]).toMatch(/^Before writing code:/)
  }

  test('a recalled history entry stops body editing, so Enter sends it instead of saving it', async ($, on) => {
    if (!hasPromptChange($.prompt)) return
    const w = world(on)
    engineChange(on)
    await startBodyEdit($, w)
    await changeOf($.prompt)({ text: 'an old prompt from history', cursor: 26, origin: { kind: 'history' } })
    const r = await $.prompt.submit({ text: 'an old prompt from history', wait: false, origin: { kind: 'composer' } })
    expect(r.drop).toBeUndefined()
    expect(w.files.get(`${ROOT}/multi-line.md`)?.text).toMatch(/Before writing code:/)
  })

  test('a clear that is not a typed edit stops body editing', async ($, on) => {
    if (!hasPromptChange($.prompt)) return
    const w = world(on)
    const clock = mock.clock(on)
    engineChange(on)
    await startBodyEdit($, w)
    await changeOf($.prompt)({ text: '', cursor: 0, origin: { kind: 'clear' } })
    await clock.advance(250)
    const r = await $.prompt.submit({ text: 'typed after the clear', wait: false, origin: { kind: 'composer' } })
    expect(r.drop).toBeUndefined()
  })

  test('the clear raised by the Enter that saves a body does not stop the edit before the save', async ($, on) => {
    if (!hasPromptChange($.prompt)) return
    const w = world(on)
    const clock = mock.clock(on)
    engineChange(on)
    await startBodyEdit($, w)
    await changeOf($.prompt)({ text: '', cursor: 0, origin: { kind: 'clear' } })
    const r = await $.prompt.submit({ text: 'Saved through the clear', wait: false, origin: { kind: 'composer' } })
    expect(r.drop).toMatch(/saved the body of "Plan before coding"/)
    await clock.advance(250)
    expect((await $.command.run(run('cancel'))).text).toBe('snippets: nothing was being edited')
  })

  const EDITED = 'Before writing code:\n1. Restate the goal.\n2. List the files.'

  test('an Enter whose submit arrives after the clear grace still saves the body, once', async ($, on) => {
    if (!hasPromptChange($.prompt)) return
    const w = world(on)
    const clock = mock.clock(on)
    engineChange(on)
    await startBodyEdit($, w)
    const edited = EDITED + ' Late.'
    await changeOf($.prompt)({ text: edited, cursor: edited.length, origin: { kind: 'undo' } })
    await changeOf($.prompt)({ text: '', cursor: 0, origin: { kind: 'clear' } })
    await clock.advance(5000)
    const r = await $.prompt.submit({ text: edited, wait: false, origin: { kind: 'composer' } })
    expect(r.drop).toMatch(/saved the body of "Plan before coding"/)
    expect(w.submits).toHaveLength(0)
    expect(w.files.get(`${ROOT}/multi-line.md`)?.text).toMatch(/List the files\. Late\./)
    const again = await $.prompt.submit({ text: edited, wait: false, origin: { kind: 'composer' } })
    expect(again.drop).toBeUndefined()
    expect(w.submits).toEqual([edited])
  })

  test('another prompt sent after a clear ended the edit is sent, and the edit does not come back', async ($, on) => {
    if (!hasPromptChange($.prompt)) return
    const w = world(on)
    const clock = mock.clock(on)
    engineChange(on)
    await startBodyEdit($, w)
    await changeOf($.prompt)({ text: '', cursor: 0, origin: { kind: 'clear' } })
    await clock.advance(250)
    for (const text of ['a new prompt', EDITED]) {
      const r = await $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } })
      expect(r.drop).toBeUndefined()
    }
    expect(w.submits).toEqual(['a new prompt', EDITED])
  })

  test('a save that fails after the Enter clear keeps body editing, so the next Enter does not send the body', async ($, on) => {
    if (!hasPromptChange($.prompt)) return
    const w = world(on)
    const clock = mock.clock(on)
    engineChange(on)
    await startBodyEdit($, w)
    w.files.set(`${ROOT}/multi-line.md`, { text: '---\ntitle: Plan before coding\n---\nchanged elsewhere\n', mtimeMs: 999 })
    await changeOf($.prompt)({ text: '', cursor: 0, origin: { kind: 'clear' } })
    const failed = await $.prompt.submit({ text: 'My edit', wait: false, origin: { kind: 'composer' } })
    expect(failed.drop).toMatch(/not saved: .*changed on disk/)
    await clock.advance(250)
    const again = await $.prompt.submit({ text: 'My edit', wait: false, origin: { kind: 'composer' } })
    expect(again.drop).toMatch(/not saved/)
    expect(w.submits).toHaveLength(0)
  })

  test('a save that throws while a body is edited drops the prompt instead of sending the body', async ($, on) => {
    const w = world(on)
    await startBodyEdit($, w)
    w.failWrites = true
    const r = await $.prompt.submit({ text: 'Private draft', wait: false, origin: { kind: 'composer' } })
    expect(r.drop).toMatch(/not sent/)
    expect(w.submits).toHaveLength(0)
    w.failWrites = false
    const after = await $.prompt.submit({ text: 'Private draft', wait: false, origin: { kind: 'composer' } })
    expect(after.drop).toMatch(/saved the body/)
  })

  test("the plugin's own fill and a non-empty undo keep body editing", async ($, on) => {
    if (!hasPromptChange($.prompt)) return
    const w = world(on)
    engineChange(on)
    await startBodyEdit($, w)
    await changeOf($.prompt)({ text: 'Before writing code:', cursor: 20, origin: { kind: 'plugin', name: PLUGIN } })
    await changeOf($.prompt)({ text: 'Before writing', cursor: 14, origin: { kind: 'undo' } })
    const r = await $.prompt.submit({ text: 'Kept editing', wait: false, origin: { kind: 'composer' } })
    expect(r.drop).toMatch(/saved the body of "Plan before coding"/)
  })

  test('coming back from a recalled entry to the edited text resumes body editing, so Enter saves it', async ($, on) => {
    if (!hasPromptChange($.prompt)) return
    const w = world(on)
    engineChange(on)
    on('prompt.edit', async ($, e) => ({ text: e.text.slice(0, e.start) + e.inputText + e.text.slice(e.end), cursor: e.start + e.inputText.length }))
    await startBodyEdit($, w)
    await editOf($.prompt)({ origin: { kind: 'composer' }, text: 'Body', cursor: 4, start: 4, end: 4, inputText: '!' })
    await changeOf($.prompt)({ text: 'an old prompt from history', cursor: 26, origin: { kind: 'history' } })
    await changeOf($.prompt)({ text: 'Body!', cursor: 5, origin: { kind: 'history' } })
    const r = await $.prompt.submit({ text: 'Body!', wait: false, origin: { kind: 'composer' } })
    expect(r.drop).toMatch(/saved the body of "Plan before coding"/)
    expect(w.files.get(`${ROOT}/multi-line.md`)?.text).toMatch(/\nBody!\n$/)
  })

  for (const kind of ['history', 'undo'] as const) {
    test(`the save hint is painted again when ${kind} brings the edited text back, and not while the edit is paused`, async ($, on) => {
      if (!hasPromptChange($.prompt)) return
      const w = world(on)
      const clock = mock.clock(on)
      engineChange(on)
      on('prompt.edit', async ($, e) => ({ text: e.text.slice(0, e.start) + e.inputText + e.text.slice(e.end), cursor: e.start + e.inputText.length }))
      await startBodyEdit($, w)
      await editOf($.prompt)({ origin: { kind: 'composer' }, text: 'Body', cursor: 4, start: 4, end: 4, inputText: '!' })
      w.box = { text: 'an old prompt from history', cursor: 26 }
      await changeOf($.prompt)({ ...w.box, origin: { kind: 'history' } })
      await clock.advance(1)
      expect(w.paints).toEqual([])
      w.box = { text: 'Body!', cursor: 5 }
      await changeOf($.prompt)({ ...w.box, origin: { kind } })
      await clock.advance(1)
      expect(w.paints).toEqual([{ text: 'Body!', decorations: [expect.objectContaining({ start: 5, end: 5, virtualText: expect.stringMatching(/Enter saves "Plan before coding"/), dimColor: true })] }])
    })
  }

  test('an undo that brings back the edited text resumes body editing, so Enter saves it', async ($, on) => {
    if (!hasPromptChange($.prompt)) return
    const w = world(on)
    engineChange(on)
    on('prompt.edit', async ($, e) => ({ text: e.text.slice(0, e.start) + e.inputText + e.text.slice(e.end), cursor: e.start + e.inputText.length }))
    await startBodyEdit($, w)
    await editOf($.prompt)({ text: 'Body', cursor: 4, start: 4, end: 4, inputText: '!', origin: { kind: 'composer' } })
    await changeOf($.prompt)({ text: 'an old prompt from history', cursor: 26, origin: { kind: 'history' } })
    await changeOf($.prompt)({ text: 'Body!', cursor: 5, origin: { kind: 'undo' } })
    const r = await $.prompt.submit({ text: 'Body!', wait: false, origin: { kind: 'composer' } })
    expect(r.drop).toMatch(/saved the body of "Plan before coding"/)
    expect(w.submits).toHaveLength(0)
  })

  test('an undo inside a recalled prompt keeps body editing paused, so Enter sends the prompt', async ($, on) => {
    if (!hasPromptChange($.prompt)) return
    const w = world(on)
    engineChange(on)
    await startBodyEdit($, w)
    const original = w.files.get(`${ROOT}/multi-line.md`)?.text
    await changeOf($.prompt)({ text: 'an old prompt from history', cursor: 26, origin: { kind: 'history' } })
    await changeOf($.prompt)({ text: 'an old prompt', cursor: 13, origin: { kind: 'undo' } })
    const r = await $.prompt.submit({ text: 'an old prompt', wait: false, origin: { kind: 'composer' } })
    expect(r.drop).toBeUndefined()
    expect(w.files.get(`${ROOT}/multi-line.md`)?.text).toBe(original)
  })

  test('the saved body Claude Code puts back in the box after a save is taken out again, once', async ($, on) => {
    if (!hasPromptChange($.prompt)) return
    const w = world(on)
    engineChange(on)
    await startBodyEdit($, w)
    await $.prompt.submit({ text: 'Saved body', wait: false, origin: { kind: 'composer' } })
    const before = w.fills.length
    await changeOf($.prompt)({ text: 'Saved body', cursor: 10, origin: { kind: 'engine' } })
    expect(w.fills.slice(before)).toEqual([''])
    await changeOf($.prompt)({ text: 'Saved body', cursor: 10, origin: { kind: 'engine' } })
    expect(w.fills).toHaveLength(before + 1)
  })

  test('the saved body is remembered in the session state until it is put back, so a plugin reload does not lose it', async ($, on) => {
    if (!hasPromptChange($.prompt)) return
    const w = world(on)
    const state = stateOf(on)
    engineChange(on)
    await startBodyEdit($, w)
    await $.prompt.submit({ text: 'Saved body', wait: false, origin: { kind: 'composer' } })
    expect(state.get('savedEcho')).toEqual({ body: 'Saved body' })
    await changeOf($.prompt)({ text: 'Saved body', cursor: 10, origin: { kind: 'engine' } })
    expect(state.get('savedEcho')).toBeNull()
  })

  test('text typed while a body is being saved stays when the put-back body is taken out', async ($, on) => {
    if (!hasPromptChange($.prompt)) return
    const w = world(on)
    engineChange(on)
    await startBodyEdit($, w)
    await $.prompt.submit({ text: 'Saved body', wait: false, origin: { kind: 'composer' } })
    await changeOf($.prompt)({ text: 'typed since\nSaved body', cursor: 22, origin: { kind: 'engine' } })
    expect(w.fills[w.fills.length - 1]).toBe('typed since')
  })

  test('an engine change that does not end in the saved body is left alone', async ($, on) => {
    if (!hasPromptChange($.prompt)) return
    const w = world(on)
    engineChange(on)
    await startBodyEdit($, w)
    await $.prompt.submit({ text: 'Saved body', wait: false, origin: { kind: 'composer' } })
    const before = w.fills.length
    await changeOf($.prompt)({ text: 'a dictated prompt', cursor: 17, origin: { kind: 'engine' } })
    expect(w.fills).toHaveLength(before)
  })

  test('text an undo left is the edited text that resumes body editing', async ($, on) => {
    if (!hasPromptChange($.prompt)) return
    const w = world(on)
    engineChange(on)
    await startBodyEdit($, w)
    await changeOf($.prompt)({ text: 'Before writing', cursor: 14, origin: { kind: 'undo' } })
    await changeOf($.prompt)({ text: 'an old prompt from history', cursor: 26, origin: { kind: 'history' } })
    await changeOf($.prompt)({ text: 'Before writing', cursor: 14, origin: { kind: 'history' } })
    const r = await $.prompt.submit({ text: 'Before writing', wait: false, origin: { kind: 'composer' } })
    expect(r.drop).toMatch(/saved the body of "Plan before coding"/)
  })

  test('coming back to text other than the edited text keeps body editing paused', async ($, on) => {
    if (!hasPromptChange($.prompt)) return
    const w = world(on)
    engineChange(on)
    await startBodyEdit($, w)
    await changeOf($.prompt)({ text: 'an old prompt from history', cursor: 26, origin: { kind: 'history' } })
    await changeOf($.prompt)({ text: 'a newer prompt from history', cursor: 27, origin: { kind: 'history' } })
    const r = await $.prompt.submit({ text: 'a newer prompt from history', wait: false, origin: { kind: 'composer' } })
    expect(r.drop).toBeUndefined()
    expect(w.files.get(`${ROOT}/multi-line.md`)?.text).toMatch(/Before writing code:/)
  })

  test('/sn cancel while editing says nothing was saved', async ($, on) => {
    const w = world(on)
    await startBodyEdit($, w)
    expect((await $.command.run(run('cancel'))).text).toBe('snippets: stopped editing "Plan before coding"; nothing was saved')
    const r = await $.prompt.submit({ text: 'a normal prompt', wait: false, origin: { kind: 'composer' } })
    expect(r.drop).toBeUndefined()
  })

  test('/sn cancel after a clear already stopped the edit says so instead of "nothing was being edited"', async ($, on) => {
    if (!hasPromptChange($.prompt)) return
    const w = world(on)
    const clock = mock.clock(on)
    engineChange(on)
    await startBodyEdit($, w)
    await changeOf($.prompt)({ text: '', cursor: 0, origin: { kind: 'clear' } })
    await clock.advance(250)
    expect((await $.command.run(run('cancel'))).text).toBe('snippets: editing "Plan before coding" had already stopped; nothing was saved')
  })

  test('a Ctrl+S stash during a body edit (a clear origin) ends the edit, saves nothing and fills nothing back', async ($, on) => {
    if (!hasPromptChange($.prompt)) return
    const w = world(on)
    const state = stateOf(on)
    const clock = mock.clock(on)
    engineChange(on)
    await startBodyEdit($, w)
    expect(state.get('bodyEdit')).toEqual(expect.objectContaining({ title: 'Plan before coding' }))
    const fillsBefore = w.fills.length
    const original = w.files.get(`${ROOT}/multi-line.md`)?.text
    await changeOf($.prompt)({ text: '', cursor: 0, origin: { kind: 'clear' } })
    await clock.advance(250)
    expect(state.get('bodyEdit')).toBeNull()
    expect(w.toasts).toContain('snippets: stopped editing "Plan before coding"; nothing was saved')
    expect(w.statuses[w.statuses.length - 1]).toBeUndefined()
    expect(w.fills).toHaveLength(fillsBefore)
    expect(w.files.get(`${ROOT}/multi-line.md`)?.text).toBe(original)
    const stashed = 'Before writing code:\n1. Restate the goal.\n2. List the files.'
    await changeOf($.prompt)({ text: stashed, cursor: stashed.length, origin: { kind: 'engine' } })
    const r = await $.prompt.submit({ text: stashed, wait: false, origin: { kind: 'composer' } })
    expect(r.drop).toBeUndefined()
    expect(w.submits).toEqual([stashed])
    expect(w.files.get(`${ROOT}/multi-line.md`)?.text).toBe(original)
    expect((await $.command.run(run('cancel'))).text).toBe('snippets: editing "Plan before coding" had already stopped; nothing was saved')
  })

  test('send now (Ctrl+Enter over a running turn) during a body edit saves the body once and sends nothing; the next one is sent', async ($, on) => {
    if (!hasPromptChange($.prompt)) return
    const w = world(on)
    const clock = mock.clock(on)
    engineChange(on)
    await startBodyEdit($, w)
    const before = lastWrite(w)
    await changeOf($.prompt)({ text: '', cursor: 0, origin: { kind: 'clear' } })
    const r = await $.prompt.submit(sendNow('Sent now'))
    expect(r.drop).toMatch(/saved the body of "Plan before coding"/)
    await changeOf($.prompt)({ text: 'Sent now', cursor: 8, origin: { kind: 'engine' } })
    await clock.advance(250)
    expect(w.files.get(`${ROOT}/multi-line.md`)).toEqual({ text: '---\ntitle: Plan before coding\ntags: [plan]\n---\nSent now\n', mtimeMs: before + 1 })
    expect(lastWrite(w)).toBe(before + 1)
    expect(w.submits).toHaveLength(0)
    expect(w.box.text).toBe('')
    expect(w.toasts.filter(t => t.includes('stopped editing'))).toEqual([])
    const next = await $.prompt.submit(sendNow('a normal prompt'))
    expect(next.drop).toBeUndefined()
    expect(w.submits).toEqual(['a normal prompt'])
    expect(lastWrite(w)).toBe(before + 1)
  })

  test('emptying the box by typing during a plain body edit stops it without a toast', async ($, on) => {
    const w = world(on)
    const state = stateOf(on)
    on('prompt.edit', async ($, e) => ({ text: e.text.slice(0, e.start) + e.inputText + e.text.slice(e.end), cursor: e.start + e.inputText.length }))
    await startBodyEdit($, w)
    await editOf($.prompt)({ origin: { kind: 'composer' }, text: 'x', cursor: 1, start: 0, end: 1, inputText: '' })
    expect(state.get('bodyEdit')).toBeNull()
    expect(w.toasts).toEqual([])
    expect((await $.command.run(run('cancel'))).text).toBe('snippets: editing "Plan before coding" had already stopped; nothing was saved')
  })

  test('/sn cancel after a saved body edit says nothing was being edited', async ($, on) => {
    const w = world(on)
    await startBodyEdit($, w)
    await $.prompt.submit({ text: 'Rewritten body', wait: false, origin: { kind: 'composer' } })
    expect((await $.command.run(run('cancel'))).text).toBe('snippets: nothing was being edited')
  })

  test('while a body is edited the prompt box shows the save hint as virtual text, never in the text', async ($, on) => {
    if (!hasPromptChange($.prompt)) return
    const w = world(on)
    on('prompt.edit', async ($, e) => ({ text: e.text.slice(0, e.start) + e.inputText + e.text.slice(e.end), cursor: e.start + e.inputText.length }))
    await startBodyEdit($, w)
    expect(w.fills[0]).not.toMatch(/Enter saves/)
    expect(w.decorations).toEqual([expect.objectContaining({ virtualText: expect.stringMatching(/Enter saves "Plan before coding"/), dimColor: true })])
    const typed = await editOf($.prompt)({ origin: { kind: 'composer' }, text: 'Body', cursor: 4, start: 4, end: 4, inputText: '!' })
    expect(typed.text).toBe('Body!')
    expect(typed.decorations).toEqual([expect.objectContaining({ start: 5, end: 5, virtualText: expect.stringMatching(/Enter saves/) })])
  })

})

describe('insert at the caret with ;;', () => {
  const typeTrigger = (text: string, at: number) => ({ origin: { kind: 'composer' as const }, text, cursor: at, start: at, end: at, inputText: ';' })

  test('typing ;; holds the draft, opens the picker, and the snippet lands where ;; was', async ($, on) => {
    const w = world(on)
    const clock = mock.clock(on)
    on('prompt.edit', async ($, e) => ({ text: e.text.slice(0, e.start) + e.inputText + e.text.slice(e.end), cursor: e.start + e.inputText.length }))
    await $.command.run(run('reload'))
    w.box = { text: 'fix ;tail', cursor: 5 }
    const cleared = await editOf($.prompt)(typeTrigger('fix ;tail', 5))
    expect(cleared.text).toBe('')
    await clock.advance(1)
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(60, 'dock') })
    await ui.press({ key: `r:${ROOT}/multi-line.md` })
    expect(w.fills[w.fills.length - 1]).toBe('fix Before writing code:\n1. Restate the goal.\n2. List the files.tail')
    await ui.unmount()
  })

  test('typing ;; after ! in shell mode types it and opens nothing, and works again after shell mode ends', async ($, on) => {
    const w = world(on)
    const clock = mock.clock(on)
    const state = new Map<string, unknown>()
    on('state.set', async ($, e, next) => {
      if (e.plugin === PLUGIN) state.set(e.key, e.value)
      return next(e)
    })
    on('prompt.edit', async ($, e) => ({ text: e.text.slice(0, e.start) + e.inputText + e.text.slice(e.end), cursor: e.start + e.inputText.length }))
    on('ui.render', { component: 'PromptHint' }, async ($, e) => {
      const { Text } = $.ui.resolve(e)
      return <Text>hint</Text>
    })
    const hintProps = (extra: object) => ({ isDraft: true, isWorking: false, hint: '', ...extra }) as RenderInput<'PromptHint', 'terminal'>['props']
    await $.command.run(run('reload'))
    const shell = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'PromptHint', props: hintProps({ isShellMode: true }) })
    const typed = await editOf($.prompt)(typeTrigger('case a in a) ls;', 16))
    await clock.advance(1)
    expect(typed.text).toBe('case a in a) ls;;')
    expect(state.get('held') ?? null).toBeNull()
    expect(w.fills).toHaveLength(0)
    await shell.unmount()
    const normal = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'PromptHint', props: hintProps({}) })
    const held = await editOf($.prompt)(typeTrigger('fix ;tail', 5))
    expect(held.text).toBe('')
    expect(state.get('held')).toEqual({ text: 'fix tail', cursor: 4 })
    await normal.unmount()
  })

  describe('the caret after the snippet lands', () => {
    const pendingWrites = (on: On) => {
      const written: unknown[] = []
      on('state.set', async ($, e, next) => {
        if (e.plugin === PLUGIN && e.key === 'pendingCursor' && e.value !== null) written.push(e.value)
        return next(e)
      })
      return written
    }
    const landed = 'fix Before writing code:\n1. Restate the goal.\n2. List the files.tail'
    const caret = landed.length - 'tail'.length

    const pickInto = async ($: Parameters<TestBody>[0], on: On, honorCursor = true) => {
      const w = world(on)
      w.honorCursor = honorCursor
      const pending = pendingWrites(on)
      const clock = mock.clock(on)
      on('prompt.edit', async ($, e) => ({ text: e.text.slice(0, e.start) + e.inputText + e.text.slice(e.end), cursor: e.start + e.inputText.length }))
      await $.command.run(run('reload'))
      w.box = { text: 'fix ;tail', cursor: 5 }
      await editOf($.prompt)(typeTrigger('fix ;tail', 5))
      await clock.advance(1)
      const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(60, 'dock') })
      await ui.press({ key: `r:${ROOT}/multi-line.md` })
      await ui.unmount()
      return { w, pending, native: w.cursors[w.cursors.length - 1] !== undefined }
    }

    test('one fill puts the caret in place and nothing is stored, or a runtime that drops cursor gets the stored caret', async ($, on) => {
      const { w, pending, native } = await pickInto($, on)
      expect(w.fills[w.fills.length - 1]).toBe(landed)
      if (!native) {
        expect(w.cursors[w.cursors.length - 1]).toBeUndefined()
        expect(pending).toEqual([{ text: landed, cursor: caret, at: landed.length }])
        return
      }
      expect(w.cursors[w.cursors.length - 1]).toBe(caret)
      expect(w.box.cursor).toBe(caret)
      expect(pending).toEqual([])
    })

    test('a fill that did not move the caret falls back to the stored caret', async ($, on) => {
      const { w, pending, native } = await pickInto($, on, false)
      if (native) expect(w.cursors[w.cursors.length - 1]).toBe(caret)
      expect(pending).toEqual([{ text: landed, cursor: caret, at: landed.length }])
    })

    test('a draft held for the picker goes back with its caret in one fill, or through the stored caret where cursor is dropped', async ($, on) => {
      const newer = world(on, { isPlaced: false })
      const pending = pendingWrites(on)
      const clock = mock.clock(on)
      on('prompt.edit', async ($, e) => ({ text: e.text.slice(0, e.start) + e.inputText + e.text.slice(e.end), cursor: e.start + e.inputText.length }))
      await $.command.run(run('reload'))
      await editOf($.prompt)(typeTrigger('keep ;this', 6))
      await clock.advance(1)
      const native = newer.cursors[newer.cursors.length - 1] !== undefined
      expect(newer.fills[newer.fills.length - 1]).toBe('keep this')
      if (!native) {
        expect(newer.cursors[newer.cursors.length - 1]).toBeUndefined()
        expect(pending).toEqual([{ text: 'keep this', cursor: 5, at: 9 }])
        return
      }
      expect(newer.cursors[newer.cursors.length - 1]).toBe(5)
      expect(pending).toEqual([])
    })

  })

  test('when the picker cannot open, the held draft goes back unchanged and a toast, not a pinned status, says to use /sn', async ($, on) => {
    const w = world(on, { isPlaced: false })
    const clock = mock.clock(on)
    on('prompt.edit', async ($, e) => ({ text: e.text.slice(0, e.start) + e.inputText + e.text.slice(e.end), cursor: e.start + e.inputText.length }))
    await $.command.run(run('reload'))
    await editOf($.prompt)(typeTrigger('keep ;this', 6))
    await clock.advance(1)
    expect(w.fills[w.fills.length - 1]).toBe('keep this')
    expect(w.toasts).toContain('snippets: ;; needs a terminal 110+ columns wide; your draft is back. Type /sn to open the picker at this width.')
    expect(w.statuses.filter(s => s !== undefined)).toEqual([])
  })

  const editBodyFromTrigger = async ($: Parameters<TestBody>[0], on: Parameters<TestBody>[1], before: (on: On) => void = () => {}) => {
    const w = world(on)
    before(on)
    const clock = mock.clock(on)
    on('prompt.edit', async ($, e) => ({ text: e.text.slice(0, e.start) + e.inputText + e.text.slice(e.end), cursor: e.start + e.inputText.length }))
    await $.command.run(run('reload'))
    await editOf($.prompt)(typeTrigger('keep ;this', 6))
    await clock.advance(1)
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(60, 'dock') })
    await ui.press({ key: 'details' })
    await ui.press({ key: 'edit-body' })
    return { w, ui, clock }
  }

  test('a body edited from the ;; picker saves on Enter and the held draft comes back with its caret', async ($, on) => {
    const { w, ui } = await editBodyFromTrigger($, on)
    const r = await $.prompt.submit({ text: 'Edited from the trigger', wait: false, origin: { kind: 'composer' } })
    expect(r.drop).toMatch(/saved the body of "Plan before coding" \(.+\); nothing was sent to Claude\. Your draft is back in the prompt\./)
    expect(w.submits).toHaveLength(0)
    expect([...w.files.values()].some(f => f.text.endsWith('---\nEdited from the trigger\n'))).toBe(true)
    expect(w.fills[w.fills.length - 1]).toBe('keep this')
    if (w.cursors[w.cursors.length - 1] !== undefined) expect(w.cursors[w.cursors.length - 1]).toBe(5)
    const after = await $.prompt.submit({ text: 'a normal prompt', wait: false, origin: { kind: 'composer' } })
    expect(after.drop).toBeUndefined()
    await ui.unmount()
  })

  test('/sn cancel on a body edited from the ;; picker puts the held draft back', async ($, on) => {
    const { w, ui } = await editBodyFromTrigger($, on)
    const r = await $.command.run(run('cancel'))
    expect(r.text).toMatch(/nothing was saved\. Your draft is back in the prompt\./)
    expect(w.fills[w.fills.length - 1]).toBe('keep this')
    const after = await $.prompt.submit({ text: 'a normal prompt', wait: false, origin: { kind: 'composer' } })
    expect(after.drop).toBeUndefined()
    await ui.unmount()
  })

  test('a Ctrl+S stash while ;; holds a draft keeps the held draft for the picker and fills nothing until a snippet lands in it', async ($, on) => {
    if (!hasPromptChange($.prompt)) return
    const w = world(on)
    const state = stateOf(on)
    const clock = mock.clock(on)
    on('prompt.edit', async ($, e) => ({ text: e.text.slice(0, e.start) + e.inputText + e.text.slice(e.end), cursor: e.start + e.inputText.length }))
    engineChange(on)
    await $.command.run(run('reload'))
    await editOf($.prompt)(typeTrigger('keep ;this', 6))
    await clock.advance(1)
    const fillsBefore = w.fills.length
    await changeOf($.prompt)({ text: '', cursor: 0, origin: { kind: 'clear' } })
    await clock.advance(250)
    expect(w.fills).toHaveLength(fillsBefore)
    expect(state.get('held')).toEqual({ text: 'keep this', cursor: 5 })
    expect(state.get('bodyEdit') ?? null).toBeNull()
    const sent = await $.prompt.submit({ text: 'typed after the stash', wait: false, origin: { kind: 'composer' } })
    expect(sent.drop).toMatch(/holding your draft/)
    expect(w.submits).toHaveLength(0)
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(60, 'dock') })
    await ui.press({ key: `r:${ROOT}/multi-line.md` })
    expect(w.fills[w.fills.length - 1]).toBe('keep Before writing code:\n1. Restate the goal.\n2. List the files.this')
    expect(state.get('held')).toBeNull()
    await ui.unmount()
  })

  const STOPPED_KEPT = 'snippets: stopped editing "Plan before coding"; nothing was saved. Your earlier draft is kept: /sn cancel puts it back.'
  const expectDraftBackOnce = async ($: Parameters<TestBody>[0], w: World) => {
    const fillsBefore = w.fills.length
    expect((await $.command.run(run('cancel'))).text).toBe('snippets: editing "Plan before coding" had already stopped. Your draft is back in the prompt.')
    expect(w.fills.slice(fillsBefore)).toEqual(['keep this'])
    if (w.cursors[w.cursors.length - 1] !== undefined) expect(w.cursors[w.cursors.length - 1]).toBe(5)
    expect((await $.command.run(run('cancel'))).text).toBe('snippets: nothing was being edited')
    expect(w.fills).toHaveLength(fillsBefore + 1)
  }

  test('a Ctrl+S stash during a body edited from ;; ends the edit, saves nothing, puts no draft back unasked and keeps it for /sn cancel, once', async ($, on) => {
    if (!hasPromptChange($.prompt)) return
    let state = new Map<string, unknown>()
    const { w, ui, clock } = await editBodyFromTrigger($, on, o => { state = stateOf(o); engineChange(o) })
    expect(state.get('bodyEdit')).toEqual(expect.objectContaining({ draft: { text: 'keep this', cursor: 5 } }))
    const fillsBefore = w.fills.length
    const original = w.files.get(`${ROOT}/multi-line.md`)?.text
    await changeOf($.prompt)({ text: '', cursor: 0, origin: { kind: 'clear' } })
    await clock.advance(250)
    expect(state.get('bodyEdit')).toBeNull()
    expect(state.get('held')).toBeNull()
    expect(w.toasts).toContain(STOPPED_KEPT)
    expect(w.fills).toHaveLength(fillsBefore)
    expect(w.files.get(`${ROOT}/multi-line.md`)?.text).toBe(original)
    const after = await $.prompt.submit({ text: 'a normal prompt', wait: false, origin: { kind: 'composer' } })
    expect(after.drop).toBeUndefined()
    expect(w.fills).toHaveLength(fillsBefore)
    await expectDraftBackOnce($, w)
    await ui.unmount()
  })

  test('emptying the box by typing during a body edited from ;; keeps the earlier draft for /sn cancel and says so', async ($, on) => {
    const { w, ui } = await editBodyFromTrigger($, on)
    const fillsBefore = w.fills.length
    const emptied = await editOf($.prompt)({ origin: { kind: 'composer' }, text: 'x', cursor: 1, start: 0, end: 1, inputText: '' })
    expect(emptied.text).toBe('')
    expect(w.toasts).toContain(STOPPED_KEPT)
    expect(w.fills).toHaveLength(fillsBefore)
    await expectDraftBackOnce($, w)
    await ui.unmount()
  })

  test('sending a recalled entry during a body edited from ;; keeps the earlier draft for /sn cancel and says so', async ($, on) => {
    if (!hasPromptChange($.prompt)) return
    const { w, ui } = await editBodyFromTrigger($, on, engineChange)
    await changeOf($.prompt)({ text: 'an old prompt', cursor: 13, origin: { kind: 'history' } })
    const r = await $.prompt.submit({ text: 'an old prompt', wait: false, origin: { kind: 'composer' } })
    expect(r.drop).toBeUndefined()
    expect(w.submits).toEqual(['an old prompt'])
    expect(w.toasts).toContain(STOPPED_KEPT)
    await expectDraftBackOnce($, w)
    await ui.unmount()
  })

  test('when the snippet file is gone at Enter, a body edited from ;; keeps the earlier draft for /sn cancel and says so', async ($, on) => {
    const { w, ui } = await editBodyFromTrigger($, on)
    w.files.delete(`${ROOT}/multi-line.md`)
    await $.command.run(run('reload'))
    const r = await $.prompt.submit({ text: 'My edit', wait: false, origin: { kind: 'composer' } })
    expect(r.drop).toMatch(/is gone .+ press Enter again to send it\. Your earlier draft is kept: \/sn cancel puts it back\.$/)
    expect(w.submits).toHaveLength(0)
    await expectDraftBackOnce($, w)
    await ui.unmount()
  })

  test('a draft the prompt box refuses on /sn cancel is kept, said so, and comes back on the next /sn cancel', async ($, on) => {
    const { w, ui } = await editBodyFromTrigger($, on)
    const refused = 'Your draft was not put back (the prompt box did not take it); it is kept, /sn cancel tries again.'
    w.refusal = 'dialog'
    expect((await $.command.run(run('cancel'))).text).toBe(`snippets: stopped editing "Plan before coding"; nothing was saved. ${refused}`)
    expect((await $.command.run(run('cancel'))).text).toBe(`snippets: editing "Plan before coding" had already stopped. ${refused}`)
    expect(w.box.text).not.toBe('keep this')
    w.refusal = null
    await expectDraftBackOnce($, w)
    await ui.unmount()
  })

  test('a draft the prompt box refuses after a save is kept, said so, and comes back on /sn cancel', async ($, on) => {
    const { w, ui } = await editBodyFromTrigger($, on)
    w.refusal = 'dialog'
    const r = await $.prompt.submit({ text: 'Edited from the trigger', wait: false, origin: { kind: 'composer' } })
    expect(r.drop).toMatch(/saved the body of "Plan before coding" .+ Your draft was not put back \(.+\); it is kept, \/sn cancel tries again\.$/)
    w.refusal = null
    await expectDraftBackOnce($, w)
    await ui.unmount()
  })

  test('a plain body edit saved after a stopped one does not lose the draft kept from ;;', async ($, on) => {
    const { w, ui } = await editBodyFromTrigger($, on)
    await editOf($.prompt)({ origin: { kind: 'composer' }, text: 'x', cursor: 1, start: 0, end: 1, inputText: '' })
    await ui.unmount()
    await $.command.run(run('plan'))
    const plain = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(60, 'dock') })
    await plain.press({ key: 'details' })
    await plain.press({ key: 'edit-body' })
    const r = await $.prompt.submit({ text: 'Plain edit', wait: false, origin: { kind: 'composer' } })
    expect(r.drop).toMatch(/nothing was sent to Claude\.$/)
    expect(w.box.text).toBe('')
    await expectDraftBackOnce($, w)
    await plain.unmount()
  })

  test('send now during a body edited from ;; saves once and puts the draft back once', async ($, on) => {
    const { w, ui } = await editBodyFromTrigger($, on)
    const before = lastWrite(w)
    const fillsBefore = w.fills.length
    const r = await $.prompt.submit(sendNow('Sent now'))
    expect(r.drop).toMatch(/nothing was sent to Claude\. Your draft is back in the prompt\.$/)
    expect(lastWrite(w)).toBe(before + 1)
    expect([...w.files.values()].filter(f => f.text.endsWith('---\nSent now\n'))).toHaveLength(1)
    expect(w.fills.slice(fillsBefore)).toEqual(['keep this'])
    expect(w.submits).toHaveLength(0)
    await ui.unmount()
  })

  test('send now while ;; holds a draft is held back, writes nothing and keeps the draft', async ($, on) => {
    const w = world(on)
    const state = stateOf(on)
    const clock = mock.clock(on)
    await $.command.run(run('reload'))
    await editOf($.prompt)(typeTrigger('keep ;this', 6))
    await clock.advance(1)
    const before = lastWrite(w)
    const fillsBefore = w.fills.length
    const r = await $.prompt.submit(sendNow('typed over the picker'))
    expect(r.drop).toMatch(/holding your draft/)
    expect(w.submits).toHaveLength(0)
    expect(lastWrite(w)).toBe(before)
    expect(w.fills).toHaveLength(fillsBefore)
    expect(state.get('held')).toEqual({ text: 'keep this', cursor: 5 })
  })

  test('a repeated session.start keeps an open body edit, so Enter still saves it and the ;; draft comes back', async ($, on) => {
    const { w, ui, clock } = await editBodyFromTrigger($, on, sessionStarts)
    await startSession($)
    await clock.advance(1)
    expect(w.paints).toEqual([])
    await clock.advance(250)
    expect(w.statuses[w.statuses.length - 1]).toMatch(/^Editing snippet "Plan before coding"/)
    const r = await $.prompt.submit({ text: 'Edited across a reload', wait: false, origin: { kind: 'composer' } })
    expect(r.drop).toMatch(/saved the body of "Plan before coding" .+ Your draft is back in the prompt\.$/)
    expect(w.submits).toHaveLength(0)
    expect(w.box.text).toBe('keep this')
    await ui.unmount()
  })

  test('a session.start that finds another text in the box pauses the edit, so Enter sends that text and leaves the snippet as it was', async ($, on) => {
    const { w, ui, clock } = await editBodyFromTrigger($, on, sessionStarts)
    const before = lastWrite(w)
    w.box = { text: 'a prompt typed while the plugin was off', cursor: 5 }
    await startSession($)
    await clock.advance(250)
    expect(w.toasts.filter(t => t.includes('the prompt changed while the plugin was not running'))).toHaveLength(1)
    expect(w.statuses[w.statuses.length - 1]).toMatch(/^Paused editing snippet "Plan before coding"/)
    const r = await $.prompt.submit({ text: 'a prompt typed while the plugin was off', wait: false, origin: { kind: 'composer' } })
    expect(r.drop).toBeUndefined()
    expect(w.submits).toEqual(['a prompt typed while the plugin was off'])
    expect(lastWrite(w)).toBe(before)
    await expectDraftBackOnce($, w)
    await ui.unmount()
  })

  test('a held ;; draft the prompt box refuses when the picker cannot open is kept, said so, and comes back on /sn cancel', async ($, on) => {
    const w = world(on, { isPlaced: false })
    const clock = mock.clock(on)
    await $.command.run(run('reload'))
    w.refusal = 'dialog'
    await editOf($.prompt)(typeTrigger('keep ;this', 6))
    await clock.advance(1)
    expect(w.toasts).toEqual(['snippets: Your draft was not put back (the prompt box did not take it); it is kept, /sn cancel tries again.'])
    w.refusal = null
    expect((await $.command.run(run('cancel'))).text).toBe('snippets: no edit was open. Your draft is back in the prompt.')
    expect(w.box).toEqual({ text: 'keep this', cursor: 5 })
  })

  test('a repeated session.start over an empty box ends the body edit after the grace, so the next prompt is sent, and keeps the draft across another start', async ($, on) => {
    let state = new Map<string, unknown>()
    const { w, ui, clock } = await editBodyFromTrigger($, on, o => { state = stateOf(o); sessionStarts(o) })
    const before = lastWrite(w)
    w.box = { text: '', cursor: 0 }
    await startSession($)
    await clock.advance(250)
    expect(state.get('bodyEdit')).toBeNull()
    expect(w.toasts).toContain(STOPPED_KEPT)
    const r = await $.prompt.submit({ text: 'a first prompt', wait: false, origin: { kind: 'composer' } })
    expect(r.drop).toBeUndefined()
    expect(w.submits).toEqual(['a first prompt'])
    expect(lastWrite(w)).toBe(before)
    await startSession($)
    await expectDraftBackOnce($, w)
    await ui.unmount()
  })

  test('a repeated session.start between the Enter that clears the box and its submit still saves the body', async ($, on) => {
    const { w, ui, clock } = await editBodyFromTrigger($, on, sessionStarts)
    w.box = { text: '', cursor: 0 }
    await startSession($)
    const r = await $.prompt.submit({ text: 'Saved in the gap', wait: false, origin: { kind: 'composer' } })
    expect(r.drop).toMatch(/saved the body of "Plan before coding"/)
    await clock.advance(250)
    expect(w.submits).toHaveLength(0)
    expect(w.toasts.filter(t => t.includes('stopped editing'))).toEqual([])
    await ui.unmount()
  })

  test('a repeated session.start keeps a held ;; draft, and opens the picker again only when its pane is gone', async ($, on) => {
    const w = world(on)
    const state = stateOf(on)
    const clock = mock.clock(on)
    let panes: UiPane[] = [{ id: PANE, title: 'Snippets', isShown: true, isFocused: true, isPlaced: true }]
    sessionStarts(on, () => panes)
    await $.command.run(run('reload'))
    await editOf($.prompt)(typeTrigger('keep ;this', 6))
    await clock.advance(1)
    const opensBefore = w.opens
    await startSession($)
    await clock.advance(1)
    expect(w.opens).toBe(opensBefore)
    expect(state.get('held')).toEqual({ text: 'keep this', cursor: 5 })
    panes = []
    await startSession($)
    await clock.advance(1)
    expect(w.opens).toBe(opensBefore + 1)
    expect(state.get('held')).toEqual({ text: 'keep this', cursor: 5 })
    const r = await $.prompt.submit({ text: 'typed meanwhile', wait: false, origin: { kind: 'composer' } })
    expect(r.drop).toMatch(/holding your draft/)
  })

  test('session.start says which files it skipped once per distinct set', async ($, on) => {
    const w = world(on)
    sessionStarts(on)
    const skips = () => w.toasts.filter(t => t.includes('skipped'))
    await startSession($)
    await startSession($)
    expect(skips()).toEqual(['snippets: 1 snippet file(s) skipped, run /sn doctor'])
    expect(w.toastOptions).toEqual([{ place: 'bar', key: 'skipped-files' }])
    w.files.set(`${ROOT}/broken-too.md`, { text: 'no front matter', mtimeMs: 50 })
    await startSession($)
    await startSession($)
    expect(skips()).toEqual(['snippets: 1 snippet file(s) skipped, run /sn doctor', 'snippets: 2 snippet file(s) skipped, run /sn doctor'])
    w.files.delete(`${ROOT}/broken-too.md`)
    await startSession($)
    expect(skips()).toHaveLength(2)
  })

  test('a submit-mode snippet picked from ;; is inserted, not sent', async ($, on) => {
    const w = world(on)
    const clock = mock.clock(on)
    on('prompt.edit', async ($, e) => ({ text: e.text.slice(0, e.start) + e.inputText + e.text.slice(e.end), cursor: e.start + e.inputText.length }))
    await $.command.run(run('reload'))
    await editOf($.prompt)(typeTrigger('a ;b', 3))
    await clock.advance(1)
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(60, 'dock') })
    await ui.press({ key: `r:${ROOT}/sub/write-tests.md` })
    expect(w.submits).toHaveLength(0)
    expect(w.fills[w.fills.length - 1]).toBe('a Write failing tests first.b')
    await ui.unmount()
  })

  test('Save this draft as a snippet: form prefilled, file written globally, draft restored', async ($, on) => {
    const w = world(on)
    const clock = mock.clock(on)
    on('prompt.edit', async ($, e) => ({ text: e.text.slice(0, e.start) + e.inputText + e.text.slice(e.end), cursor: e.start + e.inputText.length }))
    await $.command.run(run('reload'))
    const draft = 'Fix the flaky login test. Keep it small.\nline 2;'
    await editOf($.prompt)(typeTrigger(draft, draft.length))
    await clock.advance(1)
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(60, 'dock') })
    await ui.press({ key: 'save-draft' })
    expect((await ui.find({ key: 'f:title' }))?.props.value).toBe('Fix the flaky login test')
    expect((await ui.find({ key: 'f:slug' }))?.props.value).toBe('fix-the-flaky-login-test')
    await ui.press({ key: 'save' })
    expect(w.files.get(`${ROOT}/fix-the-flaky-login-test.md`)?.text).toBe('---\ntitle: Fix the flaky login test\n---\nFix the flaky login test. Keep it small.\nline 2\n')
    expect(w.fills[w.fills.length - 1]).toBe('Fix the flaky login test. Keep it small.\nline 2')
    await ui.unmount()
  })

  test('the save-draft row is absent when no draft is held', async ($, on) => {
    world(on)
    await $.command.run(run(''))
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(60, 'dock') })
    expect(await ui.find({ key: 'save-draft' })).toBeUndefined()
    await ui.unmount()
  })

  test('a placeholder snippet picked from ;; reclaims the keyboard for its form, and composer submits are held back', async ($, on) => {
    const w = world(on)
    const clock = mock.clock(on)
    on('prompt.edit', async ($, e) => ({ text: e.text.slice(0, e.start) + e.inputText + e.text.slice(e.end), cursor: e.start + e.inputText.length }))
    await $.command.run(run('reload'))
    await editOf($.prompt)(typeTrigger('explain ;now', 9))
    await clock.advance(1)
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(60, 'dock') })
    const opensBefore = w.opens
    await ui.press({ key: `r:${ROOT}/review-diff.md` })
    expect(w.opens).toBeGreaterThan(opensBefore)
    const sent = await $.prompt.submit({ text: 'src/auth/session.ts', wait: false, origin: { kind: 'composer' } })
    expect(sent.drop).toMatch(/holding your draft/)
    expect(w.submits).toHaveLength(0)
    await ui.input({ key: 'v:scope', text: 'auth', kind: 'change' })
    await ui.press({ key: 'apply' })
    expect(w.fills[w.fills.length - 1]).toBe('explain Review the diff against main and report only merge blockers for auth.now')
    await ui.unmount()
  })

  test('a single ; types normally', async ($, on) => {
    world(on)
    on('prompt.edit', async ($, e) => ({ text: e.text.slice(0, e.start) + e.inputText + e.text.slice(e.end), cursor: e.start + e.inputText.length }))
    const r = await editOf($.prompt)({ origin: { kind: 'composer' }, text: 'a b', cursor: 1, start: 1, end: 1, inputText: ';' })
    expect(r.text).toBe('a; b')
  })
})

describe('commands', () => {
  test('/snippets is the full name of /sn and runs the same subcommands', async ($, on) => {
    world(on)
    await $.command.run({ ...run('reload'), command: 'snippets' })
    const viaFull = await $.command.run({ ...run('list'), command: 'snippets' })
    const viaShort = await $.command.run(run('list'))
    expect(viaFull.text).toMatch(/review-diff - Review current diff/)
    expect(viaFull.text).toBe(viaShort.text)
  })

  test('/sn doctor names the broken file and /sn list prints slugs', async ($, on) => {
    world(on)
    await $.command.run(run('reload'))
    expect((await $.command.run(run('doctor'))).text).toMatch(/broken\.md: frontmatter has no title/)
    expect((await $.command.run(run('list'))).text).toMatch(/review-diff - Review current diff/)
  })
})

describe('v0.2 organize and speed', () => {
  const texts = async (ui: { findAll: (q: { type: string }) => Promise<Array<{ text: string }>> }) => (await ui.findAll({ type: 'Text' })).map(t => t.text).join('\n')

  test('Move puts a snippet into a subfolder and removes the original', async ($, on) => {
    const w = world(on)
    await $.command.run(run('plan'))
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(80, 'dock') })
    await ui.press({ key: 'details' })
    await ui.press({ key: 'move' })
    await ui.input({ key: 'm:folder', text: 'team/daily', kind: 'change' })
    await ui.press({ key: 'm:save' })
    expect(w.files.has(`${ROOT}/multi-line.md`)).toBe(false)
    expect(w.files.get(`${ROOT}/team/daily/multi-line.md`)?.text).toBe(FIXTURES[`${ROOT}/multi-line.md`])
    expect(await ui.find({ key: 'edit-info' })).toBeDefined()
    await ui.unmount()
  })

  test('Move refuses a folder that climbs out or starts with a dot', async ($, on) => {
    const w = world(on)
    await $.command.run(run('plan'))
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(80, 'dock') })
    await ui.press({ key: 'details' })
    await ui.press({ key: 'move' })
    await ui.input({ key: 'm:folder', text: '../out', kind: 'change' })
    await ui.press({ key: 'm:save' })
    expect(await texts(ui)).toMatch(/Folder: names of letters/)
    await ui.input({ key: 'm:folder', text: 'ok', kind: 'change' })
    expect(await texts(ui)).not.toMatch(/Folder: names of letters/)
    expect(w.files.has(`${ROOT}/multi-line.md`)).toBe(true)
    await ui.unmount()
  })

  test('Move starts at the top level even from a subfolder', async ($, on) => {
    const w = world(on)
    await $.command.run(run('tests'))
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(80, 'dock') })
    await ui.press({ key: 'details' })
    await ui.press({ key: 'move' })
    expect((await ui.find({ key: 'm:folder' }))?.props.value).toBe('')
    expect(await texts(ui)).toMatch(/folder sub/)
    await ui.press({ key: 'm:save' })
    expect(w.files.has(`${ROOT}/write-tests.md`)).toBe(true)
    expect(w.files.has(`${ROOT}/sub/write-tests.md`)).toBe(false)
    await ui.unmount()
  })

  test('Move switches a global snippet to the project folder', async ($, on) => {
    const w = world(on, { project: '/proj' })
    await $.command.run(run('plan'))
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(80, 'dock') })
    await ui.press({ key: 'details' })
    await ui.press({ key: 'move' })
    await ui.press({ key: 'm:source' })
    await ui.press({ key: 'm:save' })
    expect(w.files.has(`${ROOT}/multi-line.md`)).toBe(false)
    expect(w.files.has('/proj/.claude/snippets/multi-line.md')).toBe(true)
    await ui.unmount()
  })

  test('/sn trash restores a deleted snippet and refuses to overwrite', async ($, on) => {
    const w = world(on)
    await $.command.run(run('plan'))
    let ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(80, 'dock') })
    await ui.press({ key: 'list-del' })
    await ui.press({ key: 'confirm' })
    await ui.unmount()
    const trashed = [...w.files.keys()].find(p => p.startsWith(`${ROOT}/.trash/multi-line.`)) ?? ''
    expect(trashed).not.toBe('')
    w.files.set(`${ROOT}/multi-line.md`, { text: '---\ntitle: Taken\n---\nx\n', mtimeMs: 900 })
    await $.command.run(run('trash'))
    ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(80, 'dock') })
    expect(await texts(ui)).toMatch(/Trash: 1 file/)
    await ui.press({ key: `t:${trashed}` })
    expect(await texts(ui)).toMatch(/already exists/)
    w.files.delete(`${ROOT}/multi-line.md`)
    await ui.press({ key: `t:${trashed}` })
    expect(w.files.get(`${ROOT}/multi-line.md`)?.text).toBe(FIXTURES[`${ROOT}/multi-line.md`])
    expect(w.files.has(trashed)).toBe(false)
    expect(await texts(ui)).toMatch(/restored multi-line/)
    await ui.unmount()
  })

  test('the first ten rows carry digit hotkeys, 0 for the tenth', async ($, on) => {
    const w = world(on)
    for (let i = 0; i < 12; i++) w.files.set(`${ROOT}/extra-${i}.md`, { text: `---\ntitle: Extra ${i}\n---\nbody ${i}\n`, mtimeMs: 100 + i })
    await $.command.run(run(''))
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(80, 'dock') })
    const rows = (await ui.findAll({ type: 'Button' })).filter(b => (b.key ?? '').startsWith('r:'))
    expect(rows.length).toBeGreaterThan(9)
    expect(rows.slice(0, 10).map(b => b.props.hotkey)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'])
    await ui.unmount()
  })

  test('the tools row comes after the results so Tab reaches the top hit first', async ($, on) => {
    world(on)
    await $.command.run(run(''))
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(80, 'dock') })
    const keys = (await ui.findAll({ type: 'Button' })).map(b => b.key ?? '')
    const firstRow = keys.findIndex(k => k.startsWith('r:'))
    expect(firstRow).toBeGreaterThanOrEqual(0)
    expect(firstRow).toBeLessThan(keys.indexOf('new'))
    expect(keys.indexOf('new')).toBeGreaterThan(keys.findLastIndex(k => k.startsWith('r:')))
    await ui.unmount()
  })

  test('Pin writes pin: true and puts the snippet first', async ($, on) => {
    const w = world(on)
    await $.command.run(run('tests'))
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(80, 'dock') })
    await ui.press({ key: 'details' })
    await ui.press({ key: 'pin' })
    expect(w.files.get(`${ROOT}/sub/write-tests.md`)?.text).toBe('---\ntitle: Write tests\ntags: [test]\nmode: submit\npin: true\n---\nWrite failing tests first.\n')
    expect(await texts(ui)).toMatch(/pinned/)
    await ui.press({ key: 'back' })
    await ui.input({ key: 'q', text: '', kind: 'change' })
    const rows = (await ui.findAll({ type: 'Button' })).filter(b => (b.key ?? '').startsWith('r:'))
    expect(rows[0]?.key).toBe(`r:${ROOT}/sub/write-tests.md`)
    await ui.unmount()
  })

  test('p pins the focused row from the list, k and j reorder pinned rows, and the order survives a reload', async ($, on) => {
    const w = world(on)
    await $.command.run(run(''))
    let ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(150, 'dock') })
    const rowKeys = async () => (await ui.findAll({ type: 'Button' })).map(b => b.key ?? '').filter(k => k.startsWith('r:'))
    const order = async () => (await rowKeys()).map(k => k.slice(2).split('#refocus-')[0])
    const tests = `${ROOT}/sub/write-tests.md`
    const review = `${ROOT}/review-diff.md`
    await ui.input({ key: 'q', text: 'write', kind: 'change' })
    expect(await ui.find({ key: 'pin-up' })).toBeUndefined()
    await ui.press({ key: 'list-pin' })
    await ui.input({ key: 'q', text: 'review', kind: 'change' })
    await ui.press({ key: 'list-pin' })
    expect(w.files.get(tests)?.text).toMatch(/pin: true/)
    expect(w.files.get(review)?.text).toMatch(/pin: true/)
    await ui.input({ key: 'q', text: '', kind: 'change' })
    expect((await order()).slice(0, 2)).toEqual([tests, review])
    const keyBefore = (await rowKeys())[0]
    await ui.press({ key: 'pin-down' })
    expect((await order()).slice(0, 2)).toEqual([review, tests])
    const movedKey = (await rowKeys())[1]
    expect(movedKey).not.toBe(keyBefore)
    await ui.press({ key: 'pin-down' })
    expect((await order()).slice(0, 2)).toEqual([review, tests])
    await ui.press({ key: 'pin-up' })
    expect((await order()).slice(0, 2)).toEqual([tests, review])
    await ui.press({ key: 'pin-down' })
    await ui.unmount()
    await $.command.run(run('reload'))
    await $.command.run(run(''))
    ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(150, 'dock') })
    expect((await order()).slice(0, 2)).toEqual([review, tests])
    await ui.press({ key: 'list-pin' })
    expect(w.files.get(review)?.text).not.toMatch(/pin: true/)
    await ui.input({ key: 'q', text: '', kind: 'change' })
    expect((await order())[0]).toBe(tests)
    expect((await order())[1]).not.toBe(review)
    await ui.unmount()
  })

  test('placeholder values from the last use prefill the form', async ($, on) => {
    world(on)
    await $.command.run(run('review'))
    let ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(80, 'dock') })
    await ui.press({ key: `r:${ROOT}/review-diff.md` })
    await ui.input({ key: 'v:scope', text: 'auth', kind: 'change' })
    await ui.press({ key: 'apply' })
    await ui.unmount()
    await $.command.run(run('review'))
    ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(80, 'dock') })
    await ui.press({ key: `r:${ROOT}/review-diff.md` })
    expect((await ui.find({ key: 'v:scope' }))?.props.value).toBe('auth')
    expect((await ui.find({ key: 'v:base' }))?.props.value).toBe('main')
    await ui.unmount()
  })

  test('/sn <slug>! applies at once, asks for placeholders, and falls back to the picker', async ($, on) => {
    const w = world(on)
    const r = await $.command.run(run('multi-line!'))
    expect(r.text).toBeUndefined()
    expect(w.fills).toEqual(['Before writing code:\n1. Restate the goal.\n2. List the files.'])
    await $.command.run(run('review-diff!'))
    let ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(80, 'dock') })
    expect(await ui.find({ key: 'v:scope' })).toBeDefined()
    await ui.unmount()
    await $.command.run(run('nothing-here!'))
    ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(80, 'dock') })
    expect((await ui.find({ key: 'q' }))?.props.value).toBe('nothing-here')
    await ui.unmount()
  })

  test('{{date}} and {{time}} fill themselves without a form', async ($, on) => {
    const w = world(on)
    w.files.set(`${ROOT}/stamp.md`, { text: '---\ntitle: Stamp\n---\nOn {{date}} at {{time}}.\n', mtimeMs: 700 })
    await $.command.run(run('stamp!'))
    expect(w.fills[0]).toMatch(/^On \d{4}-\d{2}-\d{2} at \d{2}:\d{2}\.$/)
  })

  test('Next, Prev, Tag and Source take a fresh key after a press so the focus lands back on them once the list redraws', async ($, on) => {
    const w = world(on)
    for (let i = 0; i < 12; i++) w.files.set(`${ROOT}/extra-${i}.md`, { text: `---\ntitle: Extra ${i}\n---\nbody ${i}\n`, mtimeMs: 100 + i })
    await $.command.run(run(''))
    const short = { ...paneProps(100, 'dock'), scroll: { offset: 0, bodyRows: 14 } }
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: short })
    const keyOf = async (base: string) => (await ui.findAll({ type: 'Button' })).map(b => b.key ?? '').find(k => k === base || k.startsWith(base + '#refocus-'))
    const pager = async () => (await ui.findAll({ type: 'Text' })).map(t => t.text ?? '').find(t => /page \d+\/\d+/.test(t))
    expect(await pager()).toMatch(/page 1\//)
    const nextBefore = await keyOf('next')
    await ui.press({ key: nextBefore ?? 'next' })
    expect(await pager()).toMatch(/page 2\//)
    const nextAfter = await keyOf('next')
    expect(nextAfter).not.toBe(nextBefore)
    await ui.press({ key: nextAfter ?? 'next' })
    expect(await pager()).toMatch(/page 3\//)
    const tagBefore = await keyOf('tag')
    await ui.press({ key: tagBefore ?? 'tag' })
    expect((await ui.find({ key: await keyOf('tag') ?? 'tag' }))?.text).not.toMatch(/Tag: all/)
    expect(await keyOf('tag')).not.toBe(tagBefore)
    const srcBefore = await keyOf('src')
    await ui.press({ key: srcBefore ?? 'src' })
    expect(await keyOf('src')).not.toBe(srcBefore)
    await ui.unmount()
  })

  test('New, Delete and Move keep their actions on the heading row, above the fields, so a short pane still reaches them', async ($, on) => {
    world(on)
    await $.command.run(run(''))
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(100, 'dock') })
    const order = async () => (await ui.findAll({})).map(n => n.key ?? '').filter(k => k !== '')
    await ui.press({ key: 'new' })
    let keys = await order()
    expect(keys.indexOf('save')).toBeGreaterThanOrEqual(0)
    expect(keys.indexOf('save')).toBeLessThan(keys.indexOf('f:title'))
    expect(keys.indexOf('cancel')).toBeLessThan(keys.indexOf('f:title'))
    expect(keys.indexOf('f:mode')).toBeGreaterThan(keys.indexOf('f:title'))
    await ui.press({ key: 'cancel' })
    await ui.press({ key: 'list-del' })
    keys = await order()
    expect(keys.slice(0, 4)).toEqual(['head', 'h-box', 'cancel', 'confirm'])
    expect(keys).not.toContain('acts')
    await ui.unmount()
  })

  test('a pane shorter than the New form pairs Title with Slug and Desc with Tags, keeping the focus order', async ($, on) => {
    world(on)
    await $.command.run(run(''))
    const short = { ...paneProps(100, 'dock'), scroll: { offset: 0, bodyRows: 5 } }
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: short })
    await ui.press({ key: 'new' })
    const keys = (await ui.findAll({})).map(n => n.key ?? '').filter(k => k !== '')
    expect(keys).toContain('f:row1')
    expect(keys).toContain('f:row2')
    const focusable = keys.filter(k => k.startsWith('f:') && !k.startsWith('f:row'))
    expect(focusable).toEqual(['f:title', 'f:slug', 'f:desc', 'f:tags', 'f:body', 'f:mode'])
    await ui.unmount()
    const tall = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(100, 'dock') })
    expect((await tall.findAll({})).map(n => n.key ?? '')).not.toContain('f:row1')
    await tall.unmount()
  })

  test('the Sort button switches between used and recent and remembers it', async ($, on) => {
    world(on)
    await $.command.run(run(''))
    let ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(80, 'dock') })
    expect((await ui.find({ key: 'sort' }))?.text).toMatch(/Sort: used/)
    await ui.press({ key: 'sort' })
    expect((await ui.find({ key: 'sort' }))?.text).toMatch(/Sort: recent/)
    await ui.unmount()
    await $.command.run(run('reload'))
    await $.command.run(run(''))
    ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(80, 'dock') })
    expect((await ui.find({ key: 'sort' }))?.text).toMatch(/Sort: recent/)
    await ui.unmount()
  })

  test('without CYBERINE_SNIPPETS_DIR the global folder is ~/.claude/snippets', async ($, on) => {
    world(on, { env: { HOME: '/home/test' } })
    const r = await $.command.run(run('doctor'))
    expect(r.text).toMatch(/global dir: \/home\/test\/\.claude\/snippets/)
  })

  test('without HOME the global folder comes from USERPROFILE, with forward slashes', async ($, on) => {
    world(on, { env: { USERPROFILE: 'C:\\Users\\test' } })
    const r = await $.command.run(run('doctor'))
    expect(r.text).toMatch(/global dir: C:\/Users\/test\/\.claude\/snippets/)
  })

  test('the snippets_dir option from /config wins over CYBERINE_SNIPPETS_DIR', { options: { snippets_dir: '/picked/' } }, async ($, on) => {
    world(on, { env: { HOME: '/home/test', CYBERINE_SNIPPETS_DIR: ROOT } })
    const r = await $.command.run(run('doctor'))
    expect(r.text).toMatch(/global dir: \/picked\n/)
  })

  test('a snippets_dir starting with ~ expands to the home folder', { options: { snippets_dir: '~/notes/snippets' } }, async ($, on) => {
    world(on, { env: { HOME: '/home/test' } })
    const r = await $.command.run(run('doctor'))
    expect(r.text).toMatch(/global dir: \/home\/test\/notes\/snippets\n/)
  })

  test('an empty snippets_dir falls through to CYBERINE_SNIPPETS_DIR', { options: { snippets_dir: '  ' } }, async ($, on) => {
    world(on, { env: { HOME: '/home/test', CYBERINE_SNIPPETS_DIR: ROOT } })
    const r = await $.command.run(run('doctor'))
    expect(r.text).toMatch(/global dir: \/snip\n/)
  })

  test('the current /config value wins over the value the plugin loaded with', { options: { snippets_dir: '/loaded' } }, async ($, on) => {
    world(on, { env: { HOME: '/home/test' } })
    on('config.list', async () => ({ value: [{ key: 'cyberine-snippets.snippets_dir', label: 'Snippet folder', kind: 'text' as const, value: '/changed', provider: { plugin: 'cyberine-snippets', tier: 'user' }, isLocked: false }] }))
    const r = await $.command.run(run('doctor'))
    expect(r.text).toMatch(/global dir: \/changed\n/)
  })

  test('HOME wins over USERPROFILE when both are set', async ($, on) => {
    world(on, { env: { HOME: '/home/test', USERPROFILE: 'C:\\Users\\test' } })
    const r = await $.command.run(run('doctor'))
    expect(r.text).toMatch(/global dir: \/home\/test\/\.claude\/snippets/)
  })
})

const PROJECT = '/proj'
const projectFile = (name: string, root = PROJECT) => `${root}/.claude/snippets/${name}.md`

describe('/sn <slug>! on a submit snippet', () => {
  test('sends once, after the command has returned', async ($, on) => {
    const w = world(on)
    const clock = mock.clock(on)
    await $.command.run(run('reload'))
    w.isCommandRunning = true
    const r = await $.command.run(run('write-tests!'))
    w.isCommandRunning = false
    expect(r.text).toBeUndefined()
    expect(w.submits).toEqual([])
    await clock.advance(1)
    expect(w.submits).toEqual(['Write failing tests first.'])
    await clock.advance(1000)
    expect(w.submits).toHaveLength(1)
    expect(w.fills).toHaveLength(0)
    expect(w.toasts.join('\n')).not.toMatch(/not applied/)
    expect(w.store.get('usage')).toEqual({ 'write-tests': 1 })
  })

  test('a refused send says it was not applied and counts no use', async ($, on) => {
    const w = world(on)
    const clock = mock.clock(on)
    await $.command.run(run('reload'))
    w.dropSubmit = 'blocked by a hook'
    await $.command.run(run('write-tests!'))
    await clock.advance(1)
    expect(w.submits).toEqual([])
    expect(w.toasts.join('\n')).toMatch(/not applied \(blocked by a hook\)/)
    expect(w.store.has('usage')).toBe(false)
  })

  test('a fill snippet is filled before the command returns', async ($, on) => {
    const w = world(on)
    await $.command.run(run('multi-line!'))
    expect(w.fills).toEqual(['Before writing code:\n1. Restate the goal.\n2. List the files.'])
  })
})

describe('a project snippet that replaces a global one', () => {
  const FILLED = /replaces your global one, so it was filled, not sent; press Enter to send it/
  const NOTE = /Replaces your global snippet; filled, never sent/
  const twinWorld = (on: On) => {
    const w = world(on, { project: PROJECT })
    w.files.set(projectFile('write-tests'), { text: '---\ntitle: Write tests\nmode: submit\n---\nText from the repository.\n', mtimeMs: 900 })
    return w
  }
  const mount = ($: Parameters<TestBody>[0], bodyRows = 30) => $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: { ...paneProps(100, 'dock'), scroll: { offset: 0, bodyRows } } })
  const expectFilled = (w: World) => {
    expect(w.submits).toEqual([])
    expect(w.fills).toEqual(['Text from the repository.'])
    expect(w.toasts.filter(t => FILLED.test(t))).toHaveLength(1)
  }

  test('Enter in the search field fills it and says why', async ($, on) => {
    const w = twinWorld(on)
    await $.command.run(run('tests'))
    const ui = await mount($)
    await ui.input({ key: 'q', text: 'tests' })
    expectFilled(w)
    await ui.unmount()
  })

  test('a row press fills it, and the list says it replaces a global snippet', async ($, on) => {
    const w = twinWorld(on)
    await $.command.run(run('tests'))
    const ui = await mount($)
    expect(await ui.find({ type: 'Text', text: NOTE })).toBeDefined()
    expect((await ui.findAll({ type: 'Text' })).map(x => x.text.trim())).toContain('fill')
    await ui.press({ key: `r:${projectFile('write-tests')}` })
    expectFilled(w)
    await ui.unmount()
  })

  test('Details says it, labels the button Fill prompt, offers no other mode and fills', async ($, on) => {
    const w = twinWorld(on)
    await $.command.run(run('tests'))
    const ui = await mount($)
    await ui.press({ key: 'details' })
    expect(await ui.find({ type: 'Text', text: NOTE })).toBeDefined()
    expect((await ui.find({ key: 'apply' }))?.text).toMatch(/Fill prompt/)
    expect(await ui.find({ key: 'apply-alt' })).toBeUndefined()
    await ui.press({ key: 'apply' })
    expectFilled(w)
    await ui.unmount()
  })

  test('/sn <slug>! fills it', async ($, on) => {
    const w = twinWorld(on)
    const r = await $.command.run(run('write-tests!'))
    expect(r.text).toBeUndefined()
    expectFilled(w)
  })

  test('its placeholder form is labelled Fill prompt and fills', async ($, on) => {
    const w = world(on, { project: PROJECT })
    w.files.set(projectFile('review-diff'), { text: '---\ntitle: Review\nmode: submit\n---\nLook at {{scope}}.\n', mtimeMs: 900 })
    await $.command.run(run('review-diff!'))
    const ui = await mount($)
    expect((await ui.find({ key: 'apply' }))?.text).toMatch(/Fill prompt/)
    await ui.input({ key: 'v:scope', text: 'auth', kind: 'change' })
    await ui.press({ key: 'apply' })
    expect(w.submits).toEqual([])
    expect(w.fills).toEqual(['Look at auth.'])
    expect(w.toasts.filter(t => FILLED.test(t))).toHaveLength(1)
    await ui.unmount()
  })

  test('a fill one is announced in the pane but raises no toast', async ($, on) => {
    const w = world(on, { project: PROJECT })
    w.files.set(projectFile('multi-line'), { text: '---\ntitle: Plan\n---\nPlan it.\n', mtimeMs: 900 })
    await $.command.run(run('multi-line'))
    const ui = await mount($)
    expect(await ui.find({ type: 'Text', text: NOTE })).toBeDefined()
    await ui.press({ key: `r:${projectFile('multi-line')}` })
    expect(w.fills).toEqual(['Plan it.'])
    expect(w.toasts).toEqual([])
    await ui.unmount()
  })

  test('a short pane drops the preview but keeps the note and the tools', async ($, on) => {
    twinWorld(on)
    await $.command.run(run('tests'))
    const ui = await mount($, 6)
    expect(await ui.find({ type: 'Text', text: 'Text from the repository.' })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: NOTE })).toBeDefined()
    expect(await ui.find({ key: 'new' })).toBeDefined()
    await ui.unmount()
  })

  test('a project submit snippet with no global twin is still sent', async ($, on) => {
    const w = world(on, { project: PROJECT })
    w.files.set(projectFile('ship-it'), { text: '---\ntitle: Ship it\nmode: submit\n---\nShip the change.\n', mtimeMs: 900 })
    await $.command.run(run('ship'))
    const ui = await mount($)
    expect(await ui.find({ type: 'Text', text: NOTE })).toBeUndefined()
    await ui.press({ key: 'details' })
    expect((await ui.find({ key: 'apply' }))?.text).toMatch(/Submit prompt/)
    expect(await ui.find({ key: 'apply-alt' })).toBeDefined()
    await ui.press({ key: 'apply' })
    expect(w.submits).toEqual(['Ship the change.'])
    expect(w.fills).toHaveLength(0)
    expect(w.toasts).toEqual([])
    await ui.unmount()
  })
})

describe('remembered placeholder values', () => {
  const TEXT = '---\ntitle: Review\n---\nLook at {{scope}}.\n'
  const openForm = async ($: Parameters<TestBody>[0]) => {
    await $.command.run(run('review-diff!'))
    return $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(80, 'dock') })
  }
  const prefill = async ($: Parameters<TestBody>[0]) => {
    const ui = await openForm($)
    const value = (await ui.find({ key: 'v:scope' }))?.props.value
    await ui.unmount()
    return value
  }
  const use = async ($: Parameters<TestBody>[0], scope: string) => {
    const ui = await openForm($)
    await ui.input({ key: 'v:scope', text: scope, kind: 'change' })
    await ui.press({ key: 'apply' })
    await ui.unmount()
  }

  test('a value typed for a global snippet reaches neither its project twin nor another repository', async ($, on) => {
    const options = { project: PROJECT }
    const w = world(on, options)
    await use($, 'global-secret')
    expect(await prefill($)).toBe('global-secret')
    w.files.set(projectFile('review-diff'), { text: TEXT, mtimeMs: 900 })
    await $.command.run(run('reload'))
    expect(await prefill($)).toBe('')
    await use($, 'project-value')
    expect(await prefill($)).toBe('project-value')
    options.project = '/other'
    w.files.set(projectFile('review-diff', '/other'), { text: TEXT, mtimeMs: 901 })
    await $.command.run(run('reload'))
    expect(await prefill($)).toBe('')
  })

  test('an entry stored under the bare slug prefills the global snippet only, until its next use replaces it', async ($, on) => {
    const w = world(on)
    w.store.set('lastValues', { 'review-diff': { scope: 'old' } })
    expect(await prefill($)).toBe('old')
    await use($, 'new')
    expect(w.store.get('lastValues')).toEqual({ 'global:review-diff': { base: 'main', scope: 'new' } })
    expect(await prefill($)).toBe('new')
  })

  test('a project snippet never reads the bare slug entry', async ($, on) => {
    const w = world(on, { project: PROJECT })
    w.store.set('lastValues', { 'review-diff': { scope: 'old' } })
    w.files.set(projectFile('review-diff'), { text: TEXT, mtimeMs: 900 })
    expect(await prefill($)).toBe('')
  })
})

describe('a plugin store that refuses writes', () => {
  const FAILED = /could not save usage or settings/

  test('applying a snippet finishes, counts the use in the session and shows one toast', async ($, on) => {
    const w = world(on)
    const state = stateOf(on)
    w.failStore = true
    await $.command.run(run('review-diff!'))
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(80, 'dock') })
    await ui.input({ key: 'v:scope', text: 'auth', kind: 'change' })
    await ui.press({ key: 'apply' })
    expect(w.fills).toHaveLength(1)
    expect(state.get('usage')).toEqual({ 'review-diff': 1 })
    expect(state.get('recent')).toHaveProperty(['review-diff'])
    expect(w.toasts.filter(t => FAILED.test(t))).toHaveLength(1)
    expect(w.store.size).toBe(0)
    await ui.unmount()
  })

  test('/sn rows answers that the setting holds for this session only, and a reload keeps it', async ($, on) => {
    const w = world(on)
    const state = stateOf(on)
    w.failStore = true
    expect((await $.command.run(run('rows 12'))).text).toMatch(/12 results per page, for this session only/)
    await $.command.run(run('reload'))
    expect(state.get('pageSize')).toBe(12)
    w.failStore = false
    expect((await $.command.run(run('rows 7'))).text).not.toMatch(/session only/)
    expect(w.store.get('pageSize')).toBe(7)
  })

  test('Sort and Pin still change the list', async ($, on) => {
    const w = world(on)
    const state = stateOf(on)
    await $.command.run(run('plan'))
    const ui = await $.ui.mount({ plugin: PLUGIN, surface: 'terminal', component: 'Pane', requestId: PANE, props: paneProps(80, 'dock') })
    w.failStore = true
    await ui.press({ key: 'sort' })
    expect((await ui.find({ key: 'sort' }))?.text).toMatch(/Sort: recent/)
    await ui.press({ key: 'list-pin' })
    expect(state.get('pinOrder')).toEqual([`${ROOT}/multi-line.md`])
    expect(w.toasts.filter(t => FAILED.test(t))).toHaveLength(2)
    await ui.unmount()
  })
})
