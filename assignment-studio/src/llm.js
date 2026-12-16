// Thin wrapper around the Claude API used by every agent.
import Anthropic from "@anthropic-ai/sdk";

export const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-5";
export const DEMO_MODE =
  process.env.DEMO_MODE === "1" ||
  (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN && process.env.DEMO_MODE !== "0");

const client = DEMO_MODE ? null : new Anthropic();

export const WEB_TOOLS = [
  { type: "web_search_20260318", name: "web_search", max_uses: 12 },
  { type: "web_fetch_20260318", name: "web_fetch", max_uses: 6 },
];

/**
 * Run one agent call with streaming.
 * @param {object} o
 * @param {string} o.system      agent role / rules
 * @param {Array}  o.content     user content blocks (text / document)
 * @param {Array}  [o.tools]     server tools (web search / fetch)
 * @param {string} [o.effort]    low | medium | high | xhigh
 * @param {number} [o.maxTokens]
 * @param {(t:string)=>void} [o.onText]  called with streamed text
 * @param {(m:string)=>void} [o.onLog]   called with progress messages
 * @returns {Promise<{text:string, sources:Array<{title:string,url:string}>, usage:{input:number,output:number}}>}
 */
export async function runAgent({ system, content, tools, effort = "high", maxTokens = 64000, onText, onLog, signal }) {
  if (DEMO_MODE) throw new Error("DEMO_MODE: runAgent should not be called");

  const messages = [{ role: "user", content }];
  const usage = { input: 0, output: 0 };
  const found = new Map();
  let text = "";

  // Loop only to continue server-tool turns that paused (pause_turn).
  for (let turn = 0; turn < 8; turn++) {
    const stream = client.beta.messages.stream(
      {
        model: MODEL,
        max_tokens: maxTokens,
        system,
        messages,
        thinking: { type: "adaptive" },
        output_config: { effort },
        ...(tools ? { tools } : {}),
        // If a safety classifier declines, retry on Anthropic's recommended fallback model.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      },
      { signal }
    );

    stream.on("streamEvent", (ev) => {
      if (ev.type === "content_block_start") {
        const b = ev.content_block;
        if (b.type === "server_tool_use") onLog?.(b.name === "web_fetch" ? "Reading a source page…" : "Searching the web…");
      }
      if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") {
        text += ev.delta.text;
        onText?.(ev.delta.text);
      }
    });

    const msg = await stream.finalMessage();
    usage.input += msg.usage?.input_tokens || 0;
    usage.output += msg.usage?.output_tokens || 0;

    for (const block of msg.content) {
      if (block.type === "server_tool_use" && block.name === "web_search" && block.input?.query) {
        onLog?.(`Searched: “${block.input.query}”`);
      }
      if (block.type === "web_search_tool_result" && Array.isArray(block.content)) {
        for (const r of block.content) if (r.url) found.set(r.url, { title: r.title, url: r.url });
      }
    }

    if (msg.stop_reason === "refusal") {
      throw new Error("The AI declined this request. Try rephrasing the brief or the extra instructions.");
    }
    if (msg.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: msg.content });
      onLog?.("Continuing research…");
      continue;
    }
    if (msg.stop_reason === "max_tokens") onLog?.("Warning: output hit the length limit and may be cut off.");
    break;
  }

  return { text: text.trim(), sources: [...found.values()], usage };
}

/** Pull the first JSON object out of a model reply (tolerates ```json fences and surrounding prose). */
export function extractJson(text) {
  const fenced = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]);
  const candidates = [...fenced.reverse(), text];
  for (const c of candidates) {
    const start = c.indexOf("{");
    const end = c.lastIndexOf("}");
    if (start === -1 || end <= start) continue;
    try {
      return JSON.parse(c.slice(start, end + 1));
    } catch {}
  }
  throw new Error("The agent did not return valid JSON. Re-run this step.");
}
