
# Build: obsidian-task-aggregates plugin

## Goal

An Obsidian plugin tightly coupled to the **Obsidian Tasks** plugin conventions.
For any note that contains tasks, it automatically writes two computed frontmatter
properties that aggregate those tasks:

- `progress` — the **least-progressed** status among all non-cancelled tasks
- `priority` — the **highest priority** among all non-done tasks

The plugin keeps these in sync on every file save and on vault open, so
Obsidian Bases can filter and sort project notes without Dataview.

## Motivation

Bases cannot read note content. By reflecting task state into frontmatter,
a Bases view over project notes becomes possible and stays accurate without
manual updates.

## Task status conventions (from Obsidian Tasks)

| Char | Meaning      | Group      |
|------|--------------|------------|
| ` `  | todo         | incomplete |
| `/`  | in-progress  | incomplete |
| `h`  | on-hold      | incomplete |
| `x`  | done         | complete   |
| `X`  | done (alt)   | complete   |
| `-`  | cancelled    | —          |

## Property definitions

### `progress`

Surfaces the **least-progressed** incomplete status across all non-cancelled
tasks in the note.

Precedence (worst → best — first match among all tasks wins):

1. `todo` — any `[ ]`
2. `on-hold` — any `[h]`
3. `in-progress` — any `[/]`
4. `done` — all remaining tasks are `[x]` / `[X]`
5. _(omit property)_ — note has no tasks, or all tasks are cancelled

Rationale: a project with even one not-yet-started task is less progressed than
one where all remaining tasks are actively in-flight. Surfacing the worst state
makes the project list an accurate health signal.

### `priority`

The highest-priority emoji found in the text of any **non-done** task
(i.e. status not `x`, `X`).

Priority order (Obsidian Tasks convention, highest → lowest):
`🔺` > `⏫` > `🔼` > `🔽` > `⏬`

If no non-done task carries a priority emoji, omit the property.

## Scope: which files are processed

Only files where the `project` frontmatter property resolves to the file's own
stem — i.e. self-referencing project root notes. Examples:

```yaml
# In "North West.md" — IS processed
project: North West

# In "Jawad Aldabas.md" — NOT processed (project points elsewhere)
project: North West
```

Non-project notes are never touched.

## Trigger points

1. **On file save** — recompute immediately for the saved file if it matches
   the scope rule.
2. **On vault open** — recompute all matching files across the vault.

## Implementation notes

- Task line regex: `/^\s*-\s+\[(.)\]\s+(.*)/gm`
- Priority emoji scan: iterate `['🔺','⏫','🔼','🔽','⏬']` — first match in
  task text wins
- Use `app.vault.process()` (Obsidian ≥ 1.7) for atomic frontmatter writes
- Only write a key if its computed value differs from the current frontmatter
  value — avoid spurious file-modified events
- When a property should be absent (no tasks, or scope rule not matched),
  remove the key from frontmatter rather than writing `null` or `""`
- Leave all other frontmatter keys untouched

## Bases query (once plugin is installed)

Replaces the `dataview` block in `Tasks.md`:

```yaml
filters:
  and:
    - 'note.progress != null'
    - not:
        - 'note.progress == "done"'
    - not:
        - file.inFolder("1-on-1 Notes")
    - not:
        - file.inFolder("Calendar")

views:
  - type: table
    name: Projects
    order:
      - note.priority
      - note.progress
```

## Acceptance criteria

- [ ] Saving a project note with `- [ ] Task A` and `- [/] Task B` writes
      `progress: todo` (todo wins over in-progress).
- [ ] Saving a project note with only `- [/] Task` writes `progress: in-progress`.
- [ ] Saving a project note with only `- [x] Task` writes `progress: done`.
- [ ] Saving a project note with `- [x] Task ⏫` and `- [ ] Task 🔺` writes
      `priority: 🔺` (non-done task with highest emoji wins).
- [ ] Saving a project note with only done/cancelled tasks omits `priority`
      from frontmatter.
- [ ] A non-project note (project ≠ file stem) is never modified.
- [ ] Opening the vault triggers recompute across all project root files.
- [ ] Existing frontmatter keys outside the computed set are preserved verbatim.
h
