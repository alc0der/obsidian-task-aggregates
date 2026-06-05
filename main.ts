import { Plugin, TFile } from "obsidian";

// Highest → lowest priority order
const PRIORITY_EMOJIS = ["🔺", "⏫", "🔼", "🔽", "⏬"] as const;
type PriorityEmoji = (typeof PRIORITY_EMOJIS)[number];
type ProgressStatus = "todo" | "on-hold" | "in-progress" | "done";

interface Aggregates {
	progress: ProgressStatus | null;
	priority: PriorityEmoji | null;
}

function stripFrontmatter(content: string): string {
	return content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
}

// Parses simple scalar frontmatter values (string, unquoted). Good enough for
// project/progress/priority which are always plain strings or emojis.
function parseFrontmatter(content: string): Record<string, string | undefined> {
	const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
	if (!fmMatch) return {};

	const result: Record<string, string | undefined> = {};
	for (const line of fmMatch[1].split(/\r?\n/)) {
		const kv = line.match(/^([\w-]+):\s*(.*?)\s*$/);
		if (!kv) continue;
		let value = kv[2];
		// Strip surrounding quotes
		if (value.length >= 2 && value[0] === value[value.length - 1] && /^["']/.test(value)) {
			value = value.slice(1, -1);
		}
		result[kv[1]] = value || undefined;
	}
	return result;
}

function computeAggregates(content: string): Aggregates {
	const body = stripFrontmatter(content);
	const taskRegex = /^\s*-\s+\[(.)\]\s+(.*)/gm;

	let hasTodo = false;
	let hasOnHold = false;
	let hasInProgress = false;
	let hasDone = false;
	let hasNonCancelled = false;
	const nonDoneTexts: string[] = [];

	let match: RegExpExecArray | null;
	while ((match = taskRegex.exec(body)) !== null) {
		const statusChar = match[1];
		const taskText = match[2];

		if (statusChar === "-") continue; // cancelled — excluded from all aggregates

		hasNonCancelled = true;

		switch (statusChar) {
			case " ":
				hasTodo = true;
				break;
			case "h":
				hasOnHold = true;
				break;
			case "/":
				hasInProgress = true;
				break;
			case "x":
			case "X":
				hasDone = true;
				break;
		}

		if (statusChar !== "x" && statusChar !== "X") {
			nonDoneTexts.push(taskText);
		}
	}

	// Progress: return worst (least-progressed) non-cancelled status
	let progress: ProgressStatus | null = null;
	if (hasNonCancelled) {
		if (hasTodo) progress = "todo";
		else if (hasOnHold) progress = "on-hold";
		else if (hasInProgress) progress = "in-progress";
		else progress = "done";
	}

	// Priority: first (highest) emoji found in any non-done task text
	let priority: PriorityEmoji | null = null;
	outer: for (const emoji of PRIORITY_EMOJIS) {
		for (const text of nonDoneTexts) {
			if (text.includes(emoji)) {
				priority = emoji;
				break outer;
			}
		}
	}

	return { progress, priority };
}

export default class TaskAggregatesPlugin extends Plugin {
	async onload() {
		// Recompute all project files once the workspace is ready
		this.app.workspace.onLayoutReady(() => {
			this.processAllProjectFiles();
		});

		// vault 'modify' fires on every save — reliable even for body-only edits
		// (metadataCache 'changed' only fires when links/headings/frontmatter change)
		this.registerEvent(
			this.app.vault.on("modify", (file) => {
				if (file instanceof TFile && file.extension === "md") {
					this.processFile(file);
				}
			})
		);

		this.addCommand({
			id: "recompute-all",
			name: "Recompute all project notes",
			callback: () => this.processAllProjectFiles(),
		});
	}

	private async processAllProjectFiles(): Promise<void> {
		const files = this.app.vault.getMarkdownFiles();
		await Promise.all(files.map((f) => this.processFile(f)));
	}

	private async processFile(file: TFile): Promise<void> {
		const content = await this.app.vault.read(file);
		const rawFm = parseFrontmatter(content);

		// Scope: only process notes whose `project` property equals the file's own stem
		if (rawFm["project"] !== file.basename) return;

		const { progress, priority } = computeAggregates(content);

		const targetProgress = progress ?? undefined;
		const targetPriority = priority ?? undefined;

		// Skip write if nothing changed — avoids re-triggering the modify event
		if (rawFm["progress"] === targetProgress && rawFm["priority"] === targetPriority) {
			return;
		}

		await this.app.fileManager.processFrontMatter(file, (frontmatter) => {
			if (progress !== null) {
				frontmatter["progress"] = progress;
			} else {
				delete frontmatter["progress"];
			}

			if (priority !== null) {
				frontmatter["priority"] = priority;
			} else {
				delete frontmatter["priority"];
			}
		});
	}
}
