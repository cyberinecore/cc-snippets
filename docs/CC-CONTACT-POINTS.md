# Claude Code contact points

Every place where this plugin depends on Claude Code behaviour. `cc-plugin-compat` judges each Claude Code release against this list, so add a row whenever the plugin starts using a new hook, output key, manifest key, component or loading rule. Plugins cannot declare a minimum Claude Code version, so "Needs CC" records the version a feature first needs.

| Contact point | Where in this repo | Needs CC | Breaks if Claude Code changes |
|---|---|---|---|
| hooks.json `modules` with one module (`./register.tsx`) | hooks/hooks.json | 2.1.300 to load; 2.1.311 tested minimum (whole plugin, since 0.2.19) | the mod stops loading |
| Mod rules: literal event names (no `*` or `session.*` hook, so the new `session.load` and `session.state` events of 2.1.333 are not heard), no dynamic import, one module per plugin | hooks/register.tsx | 2.1.287 | validate refuses the mod |
| `session.start` (resets caches and held or edit state, registers /snippets and /sn via `$.command.register`); may run twice when the plugin loads late (2.1.334) | hooks/register.tsx | 2.1.287 | the commands are missing; a late second run drops a held draft or body edit |
| `command.run` matcher `{ command: 'sn' / 'snippets' }` | hooks/register.tsx | 2.1.287 | /sn and /snippets do nothing |
| `ui.render` / `ui.focus` matcher `{ component: 'Pane', requestId }`, `ui.close` | hooks/register.tsx | 2.1.287 | the picker pane does not draw or take keys |
| `$.ui.open` from the `;;` trigger (a `prompt.edit` hook and a `$.clock.after` refocus) counts as unasked: placed from 144 columns, 110 once the person has opened the pane; `/sn` is asked and places at any width (seen live on 2.1.335) | hooks/register.tsx (openPicker, focusFromTrigger) | 2.1.287 | `;;` opens nothing in a narrower terminal; the plugin gives the draft back and a toast points to `/sn` |
| The plugin's own `$.ui.close` did not run its `ui.close` hook in live 2.1.332 to 2.1.335 runs (no `trigger: restore` in the debug log), so every path that closes the pane itself releases or restores the held draft explicitly | hooks/register.tsx (editBodyInPrompt, the save-draft path) | 2.1.287 | if Claude Code starts running it, `restoreHeld` runs twice; it is a no-op once the held draft is cleared |
| `prompt.submit` with `.catch` handler, `next.called`, `next.error.kind`, `{ drop }` result | hooks/register.tsx | 2.1.287 | Enter during a body edit sends the body instead of saving it |
| `prompt.edit` result passthrough, `start`/`end` caret | hooks/register.tsx | 2.1.287 | caret placement and the edit text break |
| `prompt.change` hooked by name (no `prompt.*` wildcard, so sec-default prints no skip notices) | hooks/register.tsx | 2.1.300 | the plugin fails validate and stops loading; pause, resume and clear detection stop |
| `prompt.change` origin kinds `history`, `clear`, `undo`, `plugin` (own changes skipped by `origin.name`); Enter raises `clear` about 43 ms before `prompt.submit` | hooks/register.tsx (CLEAR_GRACE_MS) | 2.1.300 | the 250 ms grace is too short or a body edit ends wrongly |
| `$.prompt.fill` / `read` / `submit` | hooks/register.tsx | 2.1.287 | snippets are not inserted or sent |
| `virtualText` + `dimColor` in a prompt result, always sent (no version gate since 0.2.19) | hooks/register.tsx (bodyEditHint) | 2.1.300 | the edit hint is missing or rejected |
| `$.ui.open` (`closeOnEscape`, `holdToasts`, `rows`), `focus`, `resolve`, `toast`, `status`, `log`, `close` | hooks/register.tsx | 2.1.287; VS Code pane 2.1.299 | pane, toasts or status line break |
| `$.fs.stat(path, { resolve: true }).realPath` | hooks/register.tsx (realLanding) | 2.1.287 | the real-path guard fails closed and refuses Delete, Move, Pin, Save |
| `$.fs.exists` / `list` / `read` / `write` (plain text writes; `ifVersion` and `{ base64 }` overloads exist from 2.1.333, unused) | hooks/register.tsx | 2.1.287 | snippets are not read or saved; in a background session whose folder is not trusted yet, `$.fs` follows no link out of the folder (2.1.333) |
| `$.process.run(['rm', '-f', '--', path])` | hooks/register.tsx (moveFile) | 2.1.287 | Move and Delete leave the source file; it also rejects in a background session whose folder is not trusted yet (2.1.333), where `$.fs.remove` / `rename` (2.1.333) are the alternative once the minimum allows |
| `$.state` get/set with `ifVersion`, cross-plugin ref `{ plugin, key }` | hooks/register.tsx, types/index.d.ts | 2.1.287 | edit state is lost or races |
| `$.store`, `$.clock.after`, `$.env.get`, `$.session.repo` / `root` / `version`, `$.config.list` | hooks/register.tsx | 2.1.287 | settings, timers and folder lookup fail; `$.store` writes take a cross-session lock and reject with nothing written on timeout (2.1.333), and the plugin awaits `$.store.set` without a guard |
| sec-default seating under managed settings or a Team login (bypasses prompt.section, context, compose, attachment, which the plugin does not hook) | README.md troubleshooting | 2.1.300 | it starts bypassing prompt.edit, prompt.change or prompt.submit |
| `$.ui.open` result `isPlaced` / `reason`; `ui.render` event `surface`, `props.bodyColumns`; dock width capped at 45% (2.1.305) | hooks/register.tsx | 2.1.287 | the pane lays out wrong or an open failure is missed |
| Mod elements `Box`, `Text`, `Button`, `Input` via `$.ui.resolve` | hooks/register.tsx | 2.1.287 | the pane does not draw |
| `$.prompt.fill` options `mode`, `decorations`, result `isFilled` / `refusal`; `cursor` offset always passed (2.1.309), with the `pendingCursor` plus `prompt.edit` path when fill did not place the caret | hooks/register.tsx | 2.1.287; `cursor` 2.1.309 | snippets are not inserted, or a refusal is missed |
| `prompt.edit` event `inputText`, rewrite result `{ text, cursor }`, `decorations` key | hooks/register.tsx | 2.1.287 | `;;` detection and the caret redirect break |
| A dropped `prompt.submit` puts the text back in the box through `prompt.change` origin `engine`, alone or after a newline when the box holds text (seen live on 2.1.339 to 2.1.348) | hooks/register.tsx (savedEcho, withoutSavedBody) | 2.1.300 | a saved body stays in the box and the next Enter sends it to Claude |
| `ui.render` matcher `{ component: 'PromptHint' }`, `props.isShellMode` (true after `!`, absent otherwise and before 2.1.346); raised on terminal, desktop and mobile, not VS Code | hooks/register.tsx (isShellPrompt) | 2.1.346 | `;;` opens the picker in shell mode again, or stops opening it at all if the flag stays true |
| Event fields `origin.kind`, `e.id`, `e.element`; `command.run` `e.args`, `argumentHint` | hooks/register.tsx | 2.1.287 | commands and pane keys get wrong input |
| `register(on, options)` options; `$.state` result `isSet` / `version`; `$.fs.list` entries `name`, `kind`, `mtimeMs` | hooks/register.tsx | 2.1.287 | the folder option, edit state or sort by date break |
| `prompt.submit` runs once per send; Ctrl+Enter no longer re-runs prompt hooks while a response runs (2.1.309) | hooks/register.tsx | 2.1.287 | a held draft or body edit is saved twice or sent |
| `claude plugin test` harness: `ui.render` tree with `part: { plugin }`, 10 s served-method limit; `next.origin` gains `pluginId`, `isOfficial`, `agentId`, `tool_use_id`, `isByPerson` (2.1.333), which the tests do not compare exactly | tests/ui.test.tsx | 2.1.299 | tests fail without a real break |
| `userConfig.snippets_dir` (string), read through `$.config.list` | .claude-plugin/plugin.json | 2.1.287 | the /config folder option is ignored |
| Manifest keys `types`, `displayName`, `privacyPolicyUrl`, `$schema` | .claude-plugin/plugin.json | | validate --strict or the listing fails |
| Marketplace entry `source: "./"` | .claude-plugin/marketplace.json | | install fails |
| Installed-mod rollout switch; loading in a session that fetches no feature flags (Bedrock, VS Code with telemetry off from 2.1.311) | README.md (requirements, troubleshooting) | 2.1.304 for the VS Code pane without flags | /sn is unknown or the pane never draws |
| Pane geometry `props.placement` (`dock`, `inline`, desktop `widget` seen in 2.1.332, and `full` from 2.1.334 only when asked for; every non-`inline` value is laid out as `dock`), `props.scroll.bodyRows`, `viewport.rows` | hooks/register.tsx (paneLimit, renderList) | 2.1.287 | results clip or pagination is wrong; a new placement value falls to the wrong layout |
| Control props: Button `hotkey` (digits and letters only; 2.1.333 also accepts one ASCII punctuation mark), `onPress`, `autoFocus`, `role`; Input `value`, `onInput`, `onSubmit`, `submitLabel` | hooks/register.tsx | 2.1.287 | pane keys, search and buttons stop working |
| `claude-code/testing` module: `describe`, `expect`, `mock`, `test`, type `TestBody` (no longer exported from `claude-code` in 2.1.332) | tests/ui.test.tsx | 2.1.299 | `claude plugin test` cannot run the suite |
| Local install through `claude --plugin-dir`, single-plugin vs parent-folder discovery | README.md (install) | | the plugin loads wrongly from a local checkout |
| Headless `claude -p`: commands run, no pane drawn | README.md (requirements), hooks/register.tsx | 2.1.287 | `/sn list` fails or a pane open hangs |
| `claude plugin validate --strict` type-checks the hooks module and tests against the build's `claude-code.d.ts` (2.1.323); CI runs it on `latest` | .github/workflows, hooks/register.tsx, tests/ui.test.tsx | 2.1.323 | CI fails on any type the build renames, moves or widens |

Last verified: 2.1.337 (Claude Code), 2026-12-05
