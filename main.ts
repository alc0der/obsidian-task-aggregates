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

		// non-done = status is not x or X (includes cancelled by spec, but cancelled
		// is already skipped above — so only todo/on-hold/in-progress reach here)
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
		else progress = "done"; // hasDone must be true here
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

		// Recompute on every file change (after metadata cache is refreshed)
		this.registerEvent(
			this.app.metadataCache.on("changed", (file) => {
				this.processFile(file);
			})
		);
	}

	private async processAllProjectFiles(): Promise<void> {
		const files = this.app.vault.getMarkdownFiles();
		await Promise.all(files.map((f) => this.processFile(f)));
	}

	private async processFile(file: TFile): Promise<void> {
		const cache = this.app.metadataCache.getFileCache(file);
		const fm = cache?.frontmatter;

		// Scope: only process notes whose `project` property equals the file's own stem
		if (!fm || fm["project"] !== file.basename) return;

		const content = await this.app.vault.read(file);
		const { progress, priority } = computeAggregates(content);

		// Treat null (should-be-absent) as undefined for comparison against frontmatter
		const targetProgress = progress ?? undefined;
		const targetPriority = priority ?? undefined;

		// Skip write if nothing changed — avoids spurious modify events
		if (fm["progress"] === targetProgress && fm["priority"] === targetPriority) {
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
