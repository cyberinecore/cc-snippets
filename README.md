# Cyberine Snippets

![Cyberine Snippets](assets/banner.png)

A Claude Code plugin that keeps your saved prompts as plain Markdown files and puts them in the prompt box from a keyboard picker. Type `/snippets` (or the short `/sn`), or `;;` anywhere in a prompt you are writing, find a snippet, press Enter. Snippets are files, not skills, so they cost the model no context until you use one, and you can create, edit, duplicate, move, pin, delete and restore them without leaving the session.

Requires Claude Code 2.1.333 or newer. Claude Code 2.1.300 to 2.1.332 still load the plugin, but it is not tested there: use version 0.2.24 on 2.1.311 to 2.1.332, and version 0.2.18 on 2.1.300 to 2.1.310. Claude Code refuses to load the plugin before 2.1.300; use version 0.2.16 on Claude Code 2.1.287 to 2.1.299. The plugin is a mod (function hooks), which loads in the terminal, the Desktop app's Code tab and the VS Code extension; the VS Code chat panel draws its pane from extension 2.1.299 (2.1.304 for a session that does not fetch feature flags, such as one on Amazon Bedrock). `claude -p` runs its commands but draws no pane, so use `/sn list` there.

![The picker docked beside the transcript: search, numbered results, a preview and the tools row](assets/screenshot-picker-dock.png)

![Typing "rev" narrows the list; the focused snippet previews below](assets/screenshot-picker-search.png)

## Install

```
/plugin marketplace add cyberinecore/cc-snippets
/plugin install cyberine-snippets@cyberine-snippets
```

Or from a shell, outside a session:

```
claude plugin marketplace add cyberinecore/cc-snippets
claude plugin install cyberine-snippets@cyberine-snippets
```

The two shell steps in one command:

```
claude plugin install cyberine-snippets --marketplace cyberinecore/cc-snippets
```

To try a local checkout for one session instead:

```
claude --plugin-dir /path/to/cc-snippets
```

## Snippet files

- Global: `~/.claude/snippets/**/*.md`, where `~` is `HOME`, or `USERPROFILE` when `HOME` is unset (native Windows). To use another folder, set Snippet folder (`snippets_dir`) in `/config`; a leading `~` there means your home folder. The `CYBERINE_SNIPPETS_DIR` environment variable still works and applies when Snippet folder is empty.
- Project: `<repo root>/.claude/snippets/**/*.md`. A project snippet replaces a global one with the same slug. Such a snippet is never sent for you, even with `mode: submit`: it lands in the prompt box, so a repository you cloned cannot have its own text sent in place of yours. The picker and Details say when a snippet replaces a global one.
- Files and folders whose names start with a dot are ignored, which is where `.trash` lives. Subfolders are read up to 6 levels deep, and at most 2000 files are read from each snippet folder.
- If you keep `~/.claude` in a public dotfiles repository, your global snippets are published with it. Point Snippet folder at a folder outside that repository if a snippet holds anything private.

```markdown
---
title: Review current diff
desc: Merge blockers only, file:line
tags: [review, git]
mode: fill
---
Review the diff against {{base:main}} and report only merge blockers for {{scope}}.{{cursor}}
```

| Field | Required | Meaning |
|---|---|---|
| `title` | yes | Shown in the picker |
| `slug` | no | Defaults to the file name without `.md`; usage counts, search and `/sn <slug>!` use it |
| `desc` | no | One line shown in Details and above the preview |
| `tags` | no | `[a, b]` or a block list; searchable and filterable |
| `mode` | no | `fill` (default) puts the text in the prompt box; `submit` sends it to Claude at once, except a project snippet that replaces a global one, which is only filled |
| `pin` | no | `true` puts the snippet first in the list, after the search score; pinned snippets keep the order you give them with `k` and `j` |

Placeholders in the body:

- `{{name}}` asks for a value before applying.
- `{{name:default}}` asks with the default prefilled; an empty answer keeps the default.
- `{{date}}` and `{{time}}` fill themselves with the local date (YYYY-MM-DD) and time (HH:MM); they are never asked.
- `{{cursor}}` marks where you continue typing. Claude Code gives plugins no way to move the caret, so the plugin redirects the first key you type after the fill to that mark.

A file that fails to parse is skipped and listed by `/sn doctor`; it never stops the rest from loading.

## Using the picker

### Find and use a snippet

`/snippets` (or `/sn`) opens the pane with the search field focused. Typing filters by title, slug, tags and description; a slug segment prefix ranks high, so `ci` finds `generic-ci-policy` first. Among equal matches, and for an empty search, pinned snippets come first in the order you set, then the most used ones (or the most recently used, see Sort below).

Below the search field come the results, one line each: the title, its mode, its slug, and `G` (global) or `P` (project), with `*` when pinned. Below a divider the focused snippet previews. Then sits the tools row: New, Reload, Source (all, global, project), Tag (the tags of the snippets the Source filter shows), Sort (most used or most recently used; the choice is remembered), and Details, Delete and Pin (or Unpin) for the focused result, plus Up and Down when it is pinned. The bottom line shows the counts and keys.

Down or Tab moves from the search field to the results, so the most used snippet is one key away, and on through the tools row. Enter on a result applies it, and Enter in the search field applies the top hit. Once the focus has left the search field, `1` to `9` apply the first nine rows, `o` opens the details of the focused result, `d` deletes it, `p` pins or unpins it, and on a pinned result `k` moves it up and `j` down among the pinned ones you can see; while the search field has the focus, these keys are typed into the search.

A `fill` snippet lands in the prompt box and the pane closes; a second Enter then sends it to Claude as with anything you type, so review it first. A `submit` snippet is sent at once. A project snippet that replaces a global one is the exception: it is filled, its row shows `fill`, a line under the results says what it replaces, and a notice after the fill tells you to press Enter to send it.

When you know the slug, `/sn <slug>!` skips the picker: the snippet is applied at once (a `submit` one is sent as soon as the command has finished), a snippet with placeholders opens its form, and an unknown slug opens the picker filtered by that text.

A page shows 10 results by default; `/sn rows <n>` sets it from 3 to 30 and the choice is remembered, and the pane asks Claude Code for enough rows to fit that page. Esc closes the pane on every screen. When the pane is short, the preview is dropped first. When Claude Code gives the pane fewer rows than it asks for, which happens above the prompt on a short screen, the page shrinks until the whole picker fits, so the arrows keep moving between results and tools; if even that is too tall, the counts line is dropped and the page buttons join the tools row. Details of a long snippet show as much of the body as fits and say how many lines are hidden, with the actions always visible.

### Fill placeholders

A snippet with `{{name}}` or `{{name:default}}` asks for the values first. Enter moves to the next field; the last Enter applies. The next time you use that snippet, the form starts from the values you typed last. Values are remembered per snippet: a project snippet keeps its own for each repository and never sees those you typed for a global snippet with the same slug, and they do not follow a move or a changed slug.

![The placeholder form](assets/screenshot-placeholder-form.png)

### Insert into the prompt you are writing

Type `;;` where the snippet should go. The plugin holds your draft, opens the picker, and puts the draft back with the snippet inserted at that spot; a `submit` snippet is inserted too, never sent. Esc gives the draft back unchanged. `/snippets` itself starts from an empty prompt box, since typing a command replaces what the box held. In shell mode (after `!`) `;;` stays plain text, since a shell `case` ends with it; this needs Claude Code 2.1.346 or newer.

![Typing ;; in a draft opens the picker and holds the draft](assets/screenshot-trigger-before.png)

![The snippet lands where ;; was typed](assets/screenshot-trigger-after.png)

### Save the prompt you are writing as a snippet

Type `;;` in the draft, press Up once from the search field, and choose "Save this draft as a snippet". The form takes the title from the draft's first sentence and derives the slug from it; the body is the draft. Save writes the file and puts your draft back in the prompt box, so you can still send it.

![Saving a draft as a snippet](assets/screenshot-save-draft.png)

### Create and manage snippets

New (or `/sn new`) opens the form; the slug follows the title until you edit it. New snippets go to the global folder; the Save to button switches to the project folder. A slug that is already taken in that folder is refused, with a free `-2` style slug suggested.

![Creating a snippet](assets/screenshot-new.png)

Details shows the whole snippet. Enter applies it in its own mode; the other actions have a letter key: `a` applies it in the other mode (fill a `submit` snippet, or submit a `fill` one; not offered for a project snippet that replaces a global one), `e` edits the body in the prompt box, `i` edits title, slug, description, tags and mode, `u` duplicates, `m` moves, `p` pins or unpins (writes or removes `pin: true` in the file), `d` deletes, `b` goes back to the list with the focus on that snippet's row.

![The details screen](assets/screenshot-details.png)

Editing a body: the plugin puts the body into the prompt box and the status line and a dim hint after the text say so. Change it there (multi-line works as usual), then press Enter: the text is saved to the snippet file instead of being sent to Claude. `/sn cancel`, or clearing the prompt box, stops editing without saving. Recalling a history entry pauses the edit: Enter then sends that entry to Claude as usual and ends the edit, and coming back to your edited text (Down, as Claude Code puts your draft back, or undo with `Ctrl+_`) resumes it. Slash commands typed while editing still run. If Claude Code reloads the plugin meanwhile, an open body edit and a held `;;` draft stay as they are. If the prompt box then holds another text than the plugin last saw, the edit is paused and a notice says so: Enter sends that text to Claude, and `/sn cancel` stops the edit.

When you opened the body from `;;`, saving it or `/sn cancel` puts your earlier draft back in the prompt box. If the edit ends any other way (you empty the box, stash it with Ctrl+S, send a recalled entry, or the snippet file is gone), the plugin does not touch the box: it keeps that draft, says so, and the next `/sn cancel` puts it back, once. A draft the prompt box refuses to take back is kept the same way. Only the latest such draft is kept, and only until the session ends.

Move takes the snippet to another folder. To switches between global and project (when the session has a project folder), and Folder names a subfolder such as `team/daily` (letters, digits, `.`, `_` and `-`, each part starting with a letter or digit), or stays empty for the top level. The file keeps its name and content. A snippet with the same slug already in the target source, an existing file at the target, or a file changed on disk since it was loaded stops the move.

Delete, from Details (`d`), from the Delete button, or with `d` on a result row, asks first: `y` deletes, `n` keeps it. The file moves to the `.trash` folder at the top of its snippet folder.

![Delete asks first, with No focused](assets/screenshot-delete-confirm.png)

`/sn trash` lists what is in the `.trash` folders, newest first, in pages that fit the pane (up to 15 per page). Enter on one restores it to the top of its snippet folder as `<slug>.md`; if that file already exists, the restore is refused and nothing is overwritten.

Edits, renames, moves and deletes refuse a file that changed on disk since it was loaded; reload and repeat.

### Reload after editing files outside Claude

The picker keeps the snippets it loaded. When you open it, it compares the file names and modification times in the snippet folders with what it loaded, without reading the files, and if anything was added, changed or removed it says "Snippet files changed on disk" with a Reload button. The Reload button in the tools row and `/sn reload` re-read the folders at any time.

![A file changed outside Claude: the picker offers a Reload](assets/screenshot-stale-reload.png)

## Commands

| Command | Does |
|---|---|
| `/snippets` or `/sn` | Open the picker (`/snippets` is the full name; `/sn` is the short alias, and every row below works with either) |
| `/sn <query>` | Open the picker pre-filtered |
| `/sn <slug>!` | Apply the snippet with that exact slug without the picker |
| `/sn new [slug]` | Create a snippet, optionally with that slug |
| `/sn trash` | Restore a deleted snippet |
| `/sn cancel` | Stop editing a snippet body in the prompt box, and put back the `;;` draft kept from that edit, also after the edit has ended |
| `/sn reload` | Re-read the snippet folders |
| `/sn rows [n]` | Print or set the results per page, 3 to 30 (default 10) |
| `/sn list` | Print `slug - title` per snippet |
| `/sn doctor` | Print folders, skipped files and duplicate slugs |
| `/sn help` | Print this list |

## What it reads, writes, runs and sends

- Files it reads: the Markdown files in the snippet folders (`~/.claude/snippets`, or the folder set in `/config` or in `CYBERINE_SNIPPETS_DIR`, and `<repo root>/.claude/snippets`), and the files in their `.trash` folders when you open `/sn trash`. It reads the `HOME`, `USERPROFILE` and `CYBERINE_SNIPPETS_DIR` environment variables only to find the global folder. It reads no other file.
- Settings it reads (`config.list`): only its own Snippet folder (`snippets_dir`), to find the global folder. It changes no setting.
- What it puts in a prompt it submits (`prompt.submit`): only the text of a snippet you picked whose `mode` is `submit`, or that you chose to submit in Details, with the placeholder values you typed, after you chose it. A project snippet that replaces a global one is never submitted. It never adds the content of any other file, the conversation or your draft.
- The prompt box (`prompt.read`, `prompt.fill`): it reads the draft only to insert a snippet at your caret, to hold the draft while the `;;` picker is open, and to save a draft or an edited body as a snippet file. The draft goes back into the prompt box or into that snippet file, nowhere else. While a body edit or a held draft is active, Enter in the prompt box saves or is held back instead of sending. It never reads the conversation transcript, Claude's memory or chat history.
- Files it writes (`fs.write`): only snippet `.md` files inside the snippet folders above: a snippet you create, edit, pin, move or restore, and the copy of a deleted or renamed snippet in the `.trash` folder of its snippet folder. Every write and removal is checked to stay inside those folders; it never writes build, start-up, settings or instruction files.
- Programs it runs: none. When you delete, rename, move or restore a snippet, its text is first copied to its new place (the `.trash` folder, the folder you moved it to, or back out of `.trash`), and then the file it was copied from is removed with Claude Code's file API (`fs.remove`); the path is always a snippet file inside the snippet folders.
- Hooks it registers, and what each does:
  - `session.start`: registers `/snippets` and `/sn`, loads the snippet folders, and says how many files it skipped, once per set of skipped files. Claude Code raises it again when it reloads the plugin: an open body edit then goes on (or stops, if the prompt box is empty, or pauses, if the box holds another text than the plugin last saw), and a held `;;` draft stays held, with the picker opened again if its pane is gone.
  - `command.run` for `/snippets` and `/sn`: runs the subcommands above.
  - `ui.render` and `ui.focus` for its own pane only: draws the picker and remembers which result is focused, for the preview and for `o`, `d`, Details and Delete.
  - `ui.render` for the hint line under the prompt: reads whether the prompt is in shell mode, so `;;` opens nothing there. The line itself passes through unchanged.
  - `ui.close`: when its own pane closes while a `;;` draft is held, puts that draft back in the prompt box. It ignores every other pane.
  - `prompt.edit`: notices `;;` in the prompt box, and redirects the first keystroke after a fill to the `{{cursor}}` mark. While a body is edited, it remembers the edited text in the session only, to know when you come back to it after recalling a history entry, and it adds the dim save hint drawn after the text, which never enters the text. Every other edit passes through unchanged.
  - `prompt.change`: when the box changes without a typed edit, it drops a pending `{{cursor}}` redirect, a clear or an emptied box stops a body edit without saving (a draft held from `;;` is kept for `/sn cancel`), a recalled history entry pauses it, and getting the edited text back resumes it. Right after a body is saved, it takes that body out of the box once when Claude Code puts it back. The plugin hooks no other prompt event.
  - `prompt.submit`: only while you are editing a snippet body, or while the picker holds a `;;` draft, Enter in the prompt box saves the body or is held back instead of sending; every other prompt passes through unchanged. If the save itself fails with an error, the hook still holds the text back instead of letting Claude Code send it.
- What it stores, in the plugin's own Claude Code store: a per-slug usage count and time of last use, to order results; the sort choice; the results per page; the order of pinned snippets, by file path; and the placeholder values you last typed per snippet, to prefill the form, kept apart for global snippets and for the project snippets of each repository (by the path of its snippet folder). When Claude Code cannot write the store, the action still finishes and a notice says so. Placeholder values are whatever you typed, so keep secrets out of placeholders.
- What it sends off the machine: nothing of its own. It has no network code. A snippet you fill into the prompt box, or a `submit` snippet you pick, becomes a prompt that Claude Code sends to the model like any prompt you type. See `PRIVACY.md`.
- Overwrites: every save, move and restore checks that the target file does not exist yet, and that the target and its folders land inside the snippet folders once symbolic links are followed; `/sn trash` reads only `.trash` files that land inside them too. See `SECURITY.md` for the limit of these checks. Claude Code's file API has no exclusive create, so two sessions saving the same new slug in the same instant can still overwrite one another.

## Troubleshooting

- `/sn` does nothing or is unknown: run `/plugin` and check that the plugin's mod is active. The debug log line "hooks modules are turned off for installed plugins in this process: the rollout switch served off" means Anthropic has turned installed mods off remotely for that launch; built-in mods still load and there is nothing to fix locally. Restart Claude Code later.
- Lines such as `cyberine-snippets: its prompt.context hook was skipped. "cc-plugin-sec-default" runs first and sent the event on past it.` come from versions before 0.2.17, which hooked every prompt event to stay loadable before Claude Code 2.1.300. From 0.2.17 the plugin hooks only `prompt.edit`, `prompt.change` and `prompt.submit`, so these lines no longer appear; update the plugin if you still see them.
- A snippet is missing: run `/sn doctor`, fix the file, then `/sn reload`.
- "changed on disk since it was loaded": another editor changed the file; press Reload in the picker (or run `/sn reload`) and repeat the edit.
- Text did not land in the prompt: the box refuses fills while another dialog holds the keys; close it and pick again.
- Claude cannot create a snippet for you ("is in another repository" or a similar block): a guard you configured, such as a cross-repository write hook, stops Claude's own Write tool when the snippet folder sits inside another git repository, for example a `~/.claude` kept in git. Respect the guard: set Snippet folder in `/config` to a folder the guard allows, such as `~/.local/share/cyberine-snippets`, or change the guard's own settings if you want Claude to write there.

## Develop

```
npm test                                   # packaging rules
claude plugin validate . --strict
claude plugin validate .claude-plugin/plugin.json --strict
claude plugin test .                       # unit and pane tests
```

Run the unit and pane tests with `claude plugin test .`, not `bun test`: the tests import `claude-code/testing`, which only the Claude Code runner provides, so `bun test` fails with "Cannot find module 'claude-code/testing'" before any test runs.

`hooks/register.tsx` holds every hook and every function that touches the engine, because the engine only follows `$` within one file. Pure logic lives in `src/` (parsing, placeholders, search, caret), and every visual constant the pane uses is in `src/look.ts`.

## License

MIT, see `LICENSE`.
