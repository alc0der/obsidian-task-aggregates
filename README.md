# obsidian-task-aggregates

[![Generated with Claude Code](https://img.shields.io/badge/generated%20with-Claude%20Code-blueviolet?logo=anthropic)](https://claude.ai/claude-code)

Automatically writes two frontmatter properties to any **project root note** based on the tasks it contains:

- `progress` — the least-progressed status among all non-cancelled tasks
- `priority` — the highest-priority emoji among all non-done tasks

This lets Obsidian Bases filter and sort project notes by task state without Dataview.

## Requirements

- Obsidian ≥ 1.7
- [Obsidian Tasks](https://obsidian-tasks-group.github.io/obsidian-tasks/) plugin (for task conventions)

## Installation

```sh
OBSIDIAN_PLUGINS_DIR="/path/to/your/vault/.obsidian/plugins" npm run deploy
```

Then enable **Task Aggregates** in Settings → Community Plugins.

## Which notes are processed

Only notes where the `project` frontmatter property equals the file's own name (the stem). This identifies project root notes. Both plain strings and `[[wikilinks]]` are supported.

```yaml
# In "North West.md" — processed (plain)
project: North West

# In "North West.md" — processed (wikilink)
project: "[[North West]]"

# In "meeting-2025.md" — not processed (project points elsewhere)
project: North West
```

## Computed properties

### `progress`

The worst (least-progressed) status among non-cancelled tasks:

| Value | Meaning |
|---|---|
| `todo` | at least one `[ ]` task |
| `on-hold` | no todo tasks, but at least one `[h]` |
| `in-progress` | no todo/on-hold tasks, at least one `[/]` |
| `done` | all non-cancelled tasks are `[x]` / `[X]` |
| _(absent)_ | no tasks, or all tasks are cancelled |

### `priority`

The highest-priority emoji found in any non-done task (`🔺` > `⏫` > `🔼` > `🔽` > `⏬`). Omitted if no non-done task carries a priority emoji.

## Trigger points

- **On file save** — recomputes the saved file immediately
- **On vault open** — recomputes all project root notes
- **Command palette** — run *"Task Aggregates: Recompute all project notes"* manually

## Bases query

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
