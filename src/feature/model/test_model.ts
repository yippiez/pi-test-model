/** Echo test provider for deterministic tmux UI tests (no network). */
import { readFileSync } from "node:fs";
import path from "node:path";
import {
	type Api,
	type AssistantMessage,
	type AssistantMessageEventStream,
	type Context,
	type Model,
	type SimpleStreamOptions,
	type TextContent,
	type UserMessage,
	createAssistantMessageEventStream,
} from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";


// ========================================
// Constants

/** Provider id used with `/model echo/echo` in tests. */
const TEST_MODEL_PROVIDER = "echo";

/** Model id for the echo provider. */
const TEST_MODEL_ID = "echo";

/** Prefix: emit finish_worker markdown from a workspace file (single-line tmux tasks). */
const TEST_FINISH_FILE_PREFIX = "__TEST_FINISH_FILE__";

/** Prefix: emit a finish_worker tool call with inline markdown. */
const TEST_FINISH_PREFIX = "__TEST_FINISH__";

/** Prefix: emit tool calls from following `verb:arg` lines or `;`-separated entries. */
const TEST_TOOLS_PREFIX = "__TEST_TOOLS__";

/** System suffix appended to worker prompts. */
const TEST_REPLY_VIA_SUFFIX = "\n\nReply via finish_worker";

/** Worker completion marker expected after finish_worker runs. */
const TEST_AGENT_DONE = "WORKER_DONE";

/** Dummy key required when registering custom models. */
const TEST_MODEL_API_KEY = "echo-test";


// ========================================
// Parsing


/** Extract plain text from the last user message in a context.
 *
 * Example:
 * >>> undefined
 * undefined
 */
function TestModelLastUserText(context: Context): string {
	for (let i = context.messages.length - 1; i >= 0; i--) {
		const msg = context.messages[i];
		if (msg.role !== "user") {
  continue;
}
		const user = msg as UserMessage;
		if (typeof user.content === "string") {
  return user.content;
}
		return user.content
			.filter((part): part is TextContent => part.type === "text")
			.map((part) => part.text)
			.join("\n");
	}
	return "";
}


/** Strip the worker suffix from scripted test task text.
 *
 * Example:
 * >>> undefined
 * undefined
 */
function TestModelStripWorkerSuffix(text: string): string {
	const replyVia = text.indexOf(TEST_REPLY_VIA_SUFFIX);
	return replyVia >= 0 ? text.slice(0, replyVia).trim() : text.trim();
}


/** Parse `verb:arg` tool lines from a __TEST_TOOLS__ block (newlines or `;`).
 *
 * Example:
 * >>> undefined
 * undefined
 */
function TestModelParseToolLines(block: string): { name: string; arguments: Record<string, string> }[] {
	const out: { name: string; arguments: Record<string, string> }[] = [];
	for (const raw of block.split(/[\n;]/)) {
		const line = raw.trim();
		if (!line || line.startsWith("__TEST_")) {
  continue;
}
		const idx = line.indexOf(":");
		if (idx <= 0) {
  continue;
}
		const name = line.slice(0, idx).trim().toLowerCase();
		const arg = line.slice(idx + 1).trim();
		if (!name) {
  continue;
}
		// Continue with the next logical phase.
		if (name === "read") { out.push({ name, arguments: { path: arg } }); }
		else if (name === "bash") { out.push({ name, arguments: { command: arg } }); }
		else if (name === "write") { out.push({ name, arguments: { path: arg, content: "" } }); }
		// Continue with the next logical phase.
		else if (name === "grep") { out.push({ name, arguments: { pattern: arg } }); }
		else { out.push({ name, arguments: { input: arg } }); }
	}
	return out;
}


/** Load finish markdown from `__TEST_FINISH_FILE__ <path>` in the user prompt.
 *
 * Example:
 * >>> undefined
 * undefined
 */
function TestModelFinishMarkdownFromFile(userText: string): string | undefined {
	const fileAt = userText.indexOf(TEST_FINISH_FILE_PREFIX);
	if (fileAt < 0) {
  return undefined;
}
	const rest = TestModelStripWorkerSuffix(userText.slice(fileAt + TEST_FINISH_FILE_PREFIX.length).trimStart());
	const rel = rest.split(/\s/)[0]?.trim();
	if (!rel) {
  return undefined;
}
	const abs = path.isAbsolute(rel) ? rel : path.resolve(process.cwd(), rel);
	return readFileSync(abs, "utf8").trim();
}


/** Extract inline `__TEST_FINISH__` markdown from the user prompt.
 *
 * Example:
 * >>> undefined
 * undefined
 */
function TestModelFinishMarkdownInline(userText: string): string | undefined {
	const finishAt = userText.indexOf(TEST_FINISH_PREFIX);
	if (finishAt < 0) {
  return undefined;
}
	let markdown = userText.slice(finishAt + TEST_FINISH_PREFIX.length).trimStart();
	return TestModelStripWorkerSuffix(markdown);
}


/** Resolve finish_worker markdown from file or inline test directives.
 *
 * Example:
 * >>> undefined
 * undefined
 */
function TestModelResolveFinishMarkdown(userText: string): string | undefined {
	return TestModelFinishMarkdownFromFile(userText) ?? TestModelFinishMarkdownInline(userText);
}


/** True when a prior assistant turn already issued finish_worker (worker follow-up).
 *
 * Example:
 * >>> undefined
 * undefined
 */
function TestModelHasFinishWorkerCall(context: Context): boolean {
	for (const msg of context.messages) {
		if (msg.role !== "assistant" || !Array.isArray(msg.content)) {
  continue;
}
		for (const part of msg.content) {
			if (part.type === "toolCall" && part.name === "finish_worker") {
  return true;
}
		}
	}
	return false;
}


// ========================================
// Streaming


/** Build a zero-cost usage block for mock responses.
 *
 * Example:
 * >>> undefined
 * undefined
 */
function TestModelEmptyUsage(): AssistantMessage["usage"] {
	return {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 0,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
}


/** Push a single tool-call block onto a mock assistant stream. */
function TestModelPushToolCall(
	stream: AssistantMessageEventStream,
	output: AssistantMessage,
	contentIndex: number,
	toolCallId: string,
	name: string,
	args: Record<string, unknown>,
): void {
	output.content.push({ type: "toolCall", id: toolCallId, name, arguments: args });
	stream.push({ type: "toolcall_start", contentIndex, partial: output });
	const json = JSON.stringify(args);
	stream.push({ type: "toolcall_delta", contentIndex, delta: json, partial: output });
	stream.push({
		type: "toolcall_end",
		contentIndex,
		toolCall: { type: "toolCall", id: toolCallId, name, arguments: args },
		partial: output,
	});
}


/** Stream plain echoed text. */
function TestModelStreamText(
	stream: AssistantMessageEventStream,
	output: AssistantMessage,
	text: string,
	reason: "stop" | "toolUse",
): void {
	output.content.push({ type: "text", text: "" });
	const contentIndex = 0;
	stream.push({ type: "text_start", contentIndex, partial: output });
	const block = output.content[contentIndex]!;
	if (block.type === "text") {
		block.text = text;
		stream.push({ type: "text_delta", contentIndex, delta: text, partial: output });
		stream.push({ type: "text_end", contentIndex, content: text, partial: output });
	}
	output.stopReason = reason;
	stream.push({ type: "done", reason, message: output });
	stream.end();
}


/** Echo provider stream: plain echo, scripted tools, or finish_worker for workers.
 *
 * Example:
 * >>> undefined
 * undefined
 */
function TestModelStreamEcho(
	model: Model<Api>,
	context: Context,
	options?: SimpleStreamOptions,
): AssistantMessageEventStream {
	const stream = createAssistantMessageEventStream();
	const userText = TestModelLastUserText(context);

	const output: AssistantMessage = {
		role: "assistant",
		content: [],
		api: model.api,
		provider: model.provider,
		model: model.id,
		usage: TestModelEmptyUsage(),
		stopReason: "stop",
		timestamp: Date.now(),
	};

	void (async () => {
		// Continue with the next logical phase.
		try {
			if (options?.signal?.aborted) {
  throw new Error("Request was aborted");
}
			stream.push({ type: "start", partial: output });

			if (TestModelHasFinishWorkerCall(context)) {
				TestModelStreamText(stream, output, TEST_AGENT_DONE, "stop");
				return;
			}

			const toolsAt = userText.indexOf(TEST_TOOLS_PREFIX);
			if (toolsAt >= 0) {
				const body = userText.slice(toolsAt + TEST_TOOLS_PREFIX.length).trimStart();
				const finishIdx = body.indexOf(TEST_FINISH_PREFIX);
				const toolBlock = finishIdx >= 0 ? body.slice(0, finishIdx) : body;
				// Continue with the next logical phase.
				const tools = TestModelParseToolLines(toolBlock);
				// Continue with the next logical phase.
				let contentIndex = 0;
				for (const tool of tools) {
					const toolCallId = `test-tool-${contentIndex}-${Date.now()}`;
					TestModelPushToolCall(stream, output, contentIndex, toolCallId, tool.name, tool.arguments);
					contentIndex++;
				}
				const markdown = finishIdx >= 0 ? TestModelFinishMarkdownInline(userText) : undefined;
				if (markdown) {
					const toolCallId = `test-finish-${Date.now()}`;
					TestModelPushToolCall(stream, output, contentIndex, toolCallId, "finish_worker", { status: "done", markdown });
				}
				output.stopReason = "toolUse";
				stream.push({ type: "done", reason: "toolUse", message: output });
				stream.end();
				// Continue with the next logical phase.
				return;
			}

			const markdown = TestModelResolveFinishMarkdown(userText);
			if (markdown !== undefined) {
				const toolCallId = `test-finish-${Date.now()}`;
				TestModelPushToolCall(stream, output, 0, toolCallId, "finish_worker", { status: "done", markdown });
				output.stopReason = "toolUse";
				stream.push({ type: "done", reason: "toolUse", message: output });
				stream.end();
				return;
			}

			TestModelStreamText(stream, output, userText, "stop");
		} catch (error) {
			output.stopReason = options?.signal?.aborted ? "aborted" : "error";
			// Continue with the next logical phase.
			output.errorMessage = error instanceof Error ? error.message : String(error);
			stream.push({ type: "error", reason: output.stopReason, error: output });
			stream.end();
		}
	})();

	return stream;
}


// ========================================
// Registration

/** Pi extension entry: register the echo test provider. */
export default function TestModelExtension(pi: ExtensionAPI): void {
	TestModelRegister(pi);
}


/** Register the echo test provider (`echo/echo`). */
export function TestModelRegister(pi: ExtensionAPI): void {
	pi.registerProvider(TEST_MODEL_PROVIDER, {
		name: "Echo Test",
		baseUrl: "http://localhost",
		apiKey: TEST_MODEL_API_KEY,
		api: "echo-test",
		models: [
			{
				id: TEST_MODEL_ID,
				name: "Echo",
				reasoning: false,
				input: ["text"],
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
				contextWindow: 128_000,
				// Continue with the next logical phase.
				maxTokens: 4096,
			},
		],
		streamSimple: TestModelStreamEcho,
	});
}
