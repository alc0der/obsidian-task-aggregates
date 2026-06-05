import { Notice, Plugin, TFile } from "obsidian";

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

function parseFrontmatter(content: string): Record<string, string | undefined> {
	const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
	if (!fmMatch) return {};

	const result: Record<string, string | undefined> = {};
	for (const line of fmMatch[1].split(/\r?\n/)) {
		const kv = line.match(/^([\w-]+):\s*(.*?)\s*$/);
		if (!kv) continue;
		let value = kv[2];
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

// Rewrites progress and priority lines directly in the raw frontmatter block.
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

		this.addCommand({
			id: "debug-active",
			name: "Debug active note",
			callback: async () => {
				const file = this.app.workspace.getActiveFile();
				if (!file) { new Notice("No active file"); return; }

				const content = await this.app.vault.read(file);
				const rawFm = parseFrontmatter(content);
				const body = stripFrontmatter(content);
				const { progress, priority } = computeAggregates(content);

				const projectValue = (rawFm["project"] ?? "").replace(/^\[\[(.+)\]\]$/, "$1");
				new Notice(
					`File: ${file.basename}\n` +
					`fm.project: "${rawFm["project"]}"\n` +
					`basename: "${file.basename}"\n` +
					`scope match: ${projectValue === file.basename}\n` +
					`body length: ${body.length}\n` +
					`body preview: ${JSON.stringify(body.slice(0, 60))}\n` +
					`computed progress: ${progress}\n` +
					`computed priority: ${priority}\n` +
					`current progress: ${rawFm["progress"]}\n` +
					`current priority: ${rawFm["priority"]}`,
					15000
				);
			},
		});
	}

	private async processAllProjectFiles(): Promise<void> {
		const files = this.app.vault.getMarkdownFiles();
		let updated = 0, scoped = 0;
		for (const file of files) {
			try {
				const result = await this.processFile(file);
				if (result !== "skipped") scoped++;
				if (result === "updated") updated++;
			} catch (e) {
				console.error(`[TaskAggregates] error processing ${file.path}:`, e);
			}
		}
		new Notice(`Task Aggregates: ${updated} updated, ${scoped} project note(s) found`);
	}

	private async processFile(file: TFile): Promise<"skipped" | "no-change" | "updated"> {
		const content = await this.app.vault.read(file);
		const rawFm = parseFrontmatter(content);

		const projectValue = (rawFm["project"] ?? "").replace(/^\[\[(.+)\]\]$/, "$1");
		if (projectValue !== file.basename) return "skipped";

		const { progress, priority } = computeAggregates(content);
		console.log(`[TaskAggregates] ${file.basename}: fm.project="${rawFm["project"]}" → progress=${progress} priority=${priority} (was: ${rawFm["progress"]} / ${rawFm["priority"]})`);

		if ((rawFm["progress"] ?? undefined) === (progress ?? undefined) &&
			(rawFm["priority"] ?? undefined) === (priority ?? undefined)) {
			return "no-change";
		}

		await this.app.vault.process(file, (current) =>
			applyToRawContent(current, progress, priority)
		);

		return "updated";
	}
}
