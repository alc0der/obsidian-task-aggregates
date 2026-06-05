import { Plugin, TFile } from "obsidian";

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

// Parses simple scalar frontmatter values. Handles plain strings, quoted
// strings, and [[wikilink]] values (stripped to their inner name).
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
		// Strip [[wikilink]] brackets
		value = value.replace(/^\[\[(.+)\]\]$/, "$1");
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

		if (statusChar === "-") continue;

		hasNonCancelled = true;

		switch (statusChar) {
			case " ": hasTodo = true; break;
			case "h": hasOnHold = true; break;
			case "/": hasInProgress = true; break;
			case "x": case "X": hasDone = true; break;
		}

		if (statusChar !== "x" && statusChar !== "X") {
			nonDoneTexts.push(taskText);
		}
	}

	let progress: ProgressStatus | null = null;
	if (hasNonCancelled) {
		if (hasTodo) progress = "todo";
		else if (hasOnHold) progress = "on-hold";
		else if (hasInProgress) progress = "in-progress";
		else progress = "done";
	}

	let priority: PriorityEmoji | null = null;
	outer: for (const emoji of PRIORITY_EMOJIS) {
		for (const text of nonDoneTexts) {
			if (text.includes(emoji)) { priority = emoji; break outer; }
		}
	}

	return { progress, priority };
}

function applyToRawContent(
	content: string,
	progress: ProgressStatus | null,
	priority: PriorityEmoji | null,
): string {
	const fmMatch = content.match(/^(---\r?\n)([\s\S]*?)(\r?\n---(?:\r?\n|$))/);
	if (!fmMatch) return content;

	const sep = content.includes("\r\n") ? "\r\n" : "\n";
	const lines = fmMatch[2].split(/\r?\n/).filter(l => !/^(progress|priority):\s*/.test(l));

	if (progress !== null) lines.push(`progress: ${progress}`);
	if (priority !== null) lines.push(`priority: ${priority}`);

	return fmMatch[1] + lines.join(sep) + fmMatch[3] + content.slice(fmMatch[0].length);
}

export default class TaskAggregatesPlugin extends Plugin {
	async onload() {
		this.app.workspace.onLayoutReady(() => {
			this.processAllProjectFiles();
		});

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
		for (const file of files) {
			try {
				await this.processFile(file);
			} catch (e) {
				console.error(`[TaskAggregates] error processing ${file.path}:`, e);
			}
		}
	}

	private async processFile(file: TFile): Promise<void> {
		const content = await this.app.vault.read(file);
		const rawFm = parseFrontmatter(content);

		if (rawFm["project"] !== file.basename) return;

		const { progress, priority } = computeAggregates(content);

		if ((rawFm["progress"] ?? undefined) === (progress ?? undefined) &&
			(rawFm["priority"] ?? undefined) === (priority ?? undefined)) {
			return;
		}

		await this.app.vault.process(file, (current) =>
			applyToRawContent(current, progress, priority)
		);
	}
}
