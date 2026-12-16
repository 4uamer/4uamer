// The agent team. Each step reads the approved output of the steps before it.
import { runAgent, extractJson, WEB_TOOLS, DEMO_MODE } from "./llm.js";
import { demoOutput } from "./demo.js";

export const STEPS = [
  {
    key: "brief",
    name: "Brief Analyst",
    format: "json",
    summary: "Reads the brief, rubric and files. Pulls out the real question, word count, referencing style, marking criteria and a requirements checklist.",
  },
  {
    key: "research",
    name: "Research Agent",
    format: "markdown",
    summary: "Searches the web for credible academic sources, reads the best ones, and writes research notes with a numbered source list (real URLs only).",
  },
  {
    key: "outline",
    name: "Outline Architect",
    format: "json",
    summary: "Designs the structure: thesis, sections, word budget per section, key points and which sources each section uses.",
  },
  {
    key: "draft",
    name: "Section Writers",
    format: "markdown",
    summary: "Several writer agents draft the sections in parallel, each citing only the researched sources.",
  },
  {
    key: "edit",
    name: "Editor",
    format: "markdown",
    summary: "Joins the sections into one document: smooth flow, consistent voice, correct word count and a formatted reference list.",
  },
  {
    key: "review",
    name: "Quality Reviewer",
    format: "json",
    summary: "Marks the work like a strict tutor: scores each criterion, checks every requirement and citation, and lists fixes.",
  },
  {
    key: "final",
    name: "Reviser",
    format: "markdown",
    summary: "Applies the reviewer's fixes and produces the final, ready-to-deliver version.",
  },
];

export const stepIndex = (key) => STEPS.findIndex((s) => s.key === key);

export function countWords(md = "") {
  const body = md.split(/\n#{1,3}\s*(references|reference list|bibliography|works cited)\s*\n/i)[0];
  return (body.replace(/[#*_>`|-]/g, " ").match(/[A-Za-z0-9’'][A-Za-z0-9’'.-]*/g) || []).length;
}

// ---------- shared context ----------

function orderDetails(p) {
  return [
    `Title / topic: ${p.title || "(not given)"}`,
    `Subject / module: ${p.subject || "(not given)"}`,
    `Academic level: ${p.level || "(not given)"}`,
    `Assignment type: ${p.type || "(not given)"}`,
    `Target word count: ${p.wordCount || "(not given)"}`,
    `Referencing style: ${p.referencing || "(not given)"}`,
    `Language variety: ${p.language || "UK English"}`,
  ].join("\n");
}

const ctx = (p, key) => p.steps[key]?.output || "";

function sourcesBlock(p) {
  const s = p.steps.research?.data?.sources || [];
  if (!s.length) return "No source list available.";
  return s
    .map((x) => `[${x.id}] ${x.authors || "Unknown author"} (${x.year || "n.d."}). ${x.title}. ${x.publisher || ""} ${x.url || ""}\n   Key points: ${(x.keyPoints || []).join("; ")}`)
    .join("\n");
}

const extra = (instructions) =>
  instructions?.trim() ? `\n\n<writer_instructions>\nExtra instructions from the lead writer for this run:\n${instructions.trim()}\n</writer_instructions>` : "";

const HOUSE_STYLE = `House style for all writing:
- Write as a capable student at the stated academic level would: clear, precise, analytical, not flowery.
- Use the stated language variety (default UK English spelling).
- Prefer argument and critical evaluation over description. Every paragraph should make a point, support it with evidence, and link it back to the question.
- Vary sentence length. Avoid filler phrases ("In today's world", "It is important to note", "delve", "tapestry", "plays a crucial role").
- Never invent facts, statistics, quotations or references. Only cite sources from the provided source list.`;

// ---------- step runners ----------

async function runBrief(p, o) {
  const content = [];
  for (const f of p.files || []) {
    if (f.kind === "pdf") content.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: f.data }, title: f.name });
  }
  const fileTexts = (p.files || []).filter((f) => f.kind === "text").map((f) => `--- File: ${f.name} ---\n${f.text}`).join("\n\n");
  content.push({
    type: "text",
    text: `<order_details>\n${orderDetails(p)}\n</order_details>

<brief>\n${p.brief || "(no brief pasted)"}\n</brief>

<rubric>\n${p.rubric || "(no separate rubric pasted)"}\n</rubric>

${fileTexts ? `<attached_files>\n${fileTexts}\n</attached_files>` : ""}${extra(o.instructions)}

Analyse this assignment brief. Return ONLY a JSON object with exactly these keys:
{
  "title": string,                      // a strong working title
  "assignmentType": string,             // essay, report, case study, literature review, reflective, etc.
  "centralQuestion": string,            // the real question the work must answer, in one sentence
  "academicLevel": string,
  "wordCount": number,                  // target, excluding references unless the brief says otherwise
  "referencingStyle": string,           // e.g. Harvard, APA 7, MLA 9, OSCOLA
  "learningOutcomes": [string],
  "markingCriteria": [{"criterion": string, "weight": string, "whatGoodLooksLike": string}],
  "requiredElements": [string],         // sections, models, theories, number of sources, appendices, etc.
  "constraints": [string],              // formatting, perspective, banned sources, date ranges, etc.
  "researchQuestions": [string],        // 4-8 questions the research agent should answer
  "searchKeywords": [string],
  "ambiguities": [string],              // anything unclear that the writer should check with the client
  "checklist": [string]                 // concrete pass/fail requirements to verify before delivery
}
Where the brief is silent, infer sensible defaults for the academic level and say so in "ambiguities".`,
  });
  const r = await runAgent({
    system: `You are the Brief Analyst on an academic writing team. You read assignment briefs, marking rubrics and module documents with great care and turn them into a precise, complete specification for the rest of the team. You never miss a requirement hidden in the small print.`,
    content,
    effort: "high",
    maxTokens: 16000,
    ...o,
  });
  const data = extractJson(r.text);
  return { output: JSON.stringify(data, null, 2), data, usage: r.usage };
}

async function runResearch(p, o) {
  const r = await runAgent({
    system: `You are the Research Agent on an academic writing team. You find credible, citable sources with web search and web fetch, read them, and write research notes the writers can rely on.
Source quality rules:
- Prefer peer-reviewed journal articles, academic books, systematic reviews, government and international bodies (WHO, OECD, ONS, NICE, etc.), and reputable professional bodies.
- Prefer work from the last 10 years unless a classic/seminal text is needed.
- Avoid essay mills, content farms, Wikipedia (use it only to find primary sources), and anonymous blogs.
- Only list sources you actually found in your searches. Never invent authors, years, titles, DOIs or URLs. If a detail is unknown, leave it empty.`,
    content: [
      {
        type: "text",
        text: `<order_details>\n${orderDetails(p)}\n</order_details>

<brief_analysis>\n${ctx(p, "brief")}\n</brief_analysis>${extra(o.instructions)}

Research this assignment. Aim for ${p.minSources || 10}-${(p.minSources || 10) + 5} strong sources covering every research question and marking criterion.

Write your answer in two parts:

PART 1 - Research notes in Markdown:
## Key findings
For each research question: a heading, then the main evidence, debates and statistics, citing sources as [S1], [S2]...
## Theories and models to use
## Counter-arguments and limitations
## Gaps or warnings for the writer

PART 2 - Finish with ONE fenced \`\`\`json block containing:
{"sources": [{"id": "S1", "authors": string, "year": string, "title": string, "publisher": string, "type": "journal article|book|report|website|other", "url": string, "doi": string, "keyPoints": [string], "useFor": string}]}`,
      },
    ],
    tools: WEB_TOOLS,
    effort: "high",
    maxTokens: 64000,
    ...o,
  });
  let data;
  try {
    data = extractJson(r.text);
  } catch {
    data = { sources: [] };
  }
  data.searchResults = r.sources;
  return { output: r.text, data, usage: r.usage };
}

async function runOutline(p, o) {
  const words = p.steps.brief?.data?.wordCount || p.wordCount || 2000;
  const r = await runAgent({
    system: `You are the Outline Architect on an academic writing team. You design structures that answer the question directly, map onto the marking criteria, and give each section a realistic word budget.`,
    content: [
      {
        type: "text",
        text: `<order_details>\n${orderDetails(p)}\n</order_details>
<brief_analysis>\n${ctx(p, "brief")}\n</brief_analysis>
<sources>\n${sourcesBlock(p)}\n</sources>
<research_notes>\n${ctx(p, "research")}\n</research_notes>${extra(o.instructions)}

Design the outline. The section word targets must add up to ${words} words (references excluded). Include an introduction and conclusion unless the assignment type calls for something else (e.g. report with executive summary, reflective model stages).

Return ONLY a JSON object:
{
  "title": string,
  "thesis": string,                   // the argument / main line the whole piece will take
  "approach": string,                 // 2-3 sentences on how the piece answers the question
  "sections": [{
    "id": "1",
    "heading": string,
    "wordTarget": number,
    "purpose": string,
    "keyPoints": [string],            // the paragraph-level points, in order
    "sourceIds": ["S1"],              // which sources this section should cite
    "criteriaCovered": [string]       // which marking criteria this section earns marks for
  }]
}`,
      },
    ],
    effort: "high",
    maxTokens: 16000,
    ...o,
  });
  const data = extractJson(r.text);
  return { output: JSON.stringify(data, null, 2), data, usage: r.usage };
}

async function runDraft(p, o) {
  const outline = p.steps.outline?.data;
  if (!outline?.sections?.length) throw new Error("The outline has no sections. Re-run or fix the outline step.");
  const sections = outline.sections;
  const results = new Array(sections.length);
  const usage = { input: 0, output: 0 };
  const style = p.referencing || p.steps.brief?.data?.referencingStyle || "Harvard";
  let next = 0;
  let done = 0;

  async function worker(n) {
    while (next < sections.length) {
      const i = next++;
      const s = sections[i];
      o.onLog?.(`Writer ${n} started section ${i + 1}: ${s.heading}`);
      const r = await runAgent({
        system: `You are Section Writer ${n} on an academic writing team. You write one section of a larger piece, matching the plan exactly, so the editor can join all sections seamlessly.\n\n${HOUSE_STYLE}`,
        content: [
          {
            type: "text",
            text: `<order_details>\n${orderDetails(p)}\n</order_details>
<brief_analysis>\n${ctx(p, "brief")}\n</brief_analysis>
<full_outline>\n${JSON.stringify(outline, null, 2)}\n</full_outline>
<sources>\n${sourcesBlock(p)}\n</sources>
<research_notes>\n${ctx(p, "research")}\n</research_notes>${extra(o.instructions)}

Write ONLY section ${i + 1}: "${s.heading}".
- Length: about ${s.wordTarget} words (stay within ±10%).
- Cover these points in order: ${(s.keyPoints || []).join(" | ")}
- Cite mainly ${(s.sourceIds || []).join(", ") || "the relevant sources"} using ${style} in-text citations (author, year format for author-date styles). Use the real author names and years from the source list, never the [S#] codes.
- Start with the heading as "## ${s.heading}". Use ### sub-headings only if the section is long. No reference list.
- Output the section text only, with no notes or commentary.`,
          },
        ],
        effort: "medium",
        maxTokens: 32000,
        onLog: o.onLog,
        signal: o.signal,
      });
      usage.input += r.usage.input;
      usage.output += r.usage.output;
      results[i] = r.text;
      done++;
      o.onLog?.(`Writer ${n} finished section ${i + 1} (${countWords(r.text)} words) — ${done}/${sections.length} done`);
    }
  }

  const team = Math.min(Number(process.env.WRITERS || 3), sections.length);
  await Promise.all(Array.from({ length: team }, (_, k) => worker(k + 1)));
  const output = results.join("\n\n");
  return { output, data: { wordCount: countWords(output) }, usage };
}

async function runEdit(p, o) {
  const style = p.referencing || p.steps.brief?.data?.referencingStyle || "Harvard";
  const words = p.steps.brief?.data?.wordCount || p.wordCount;
  const r = await runAgent({
    system: `You are the Editor on an academic writing team. You turn separately written sections into one polished, coherent piece that reads as if one strong student wrote it.\n\n${HOUSE_STYLE}`,
    content: [
      {
        type: "text",
        text: `<brief_analysis>\n${ctx(p, "brief")}\n</brief_analysis>
<outline>\n${ctx(p, "outline")}\n</outline>
<sources>\n${sourcesBlock(p)}\n</sources>
<draft_sections>\n${ctx(p, "draft")}\n</draft_sections>
Current draft word count: ${countWords(ctx(p, "draft"))}. Target: ${words || "as briefed"}.${extra(o.instructions)}

Edit the draft into the complete document:
1. Start with "# <title>".
2. Remove repetition between sections, add transitions, keep one consistent voice and tense.
3. Make sure the introduction sets up exactly what the body delivers and the conclusion answers the central question without new evidence.
4. Bring the length within ±5% of the target word count (excluding references).
5. Check every in-text citation is in correct ${style} format and matches a source in the list.
6. End with "## References" (or the heading the style requires): a correctly formatted ${style} reference list containing every cited source and nothing uncited, in the right order for the style. Include URLs/DOIs where known.
Output ONLY the finished document in Markdown.`,
      },
    ],
    effort: "high",
    maxTokens: 64000,
    ...o,
  });
  return { output: r.text, data: { wordCount: countWords(r.text) }, usage: r.usage };
}

async function runReview(p, o) {
  const doc = ctx(p, "edit");
  const r = await runAgent({
    system: `You are the Quality Reviewer on an academic writing team. You mark work like a strict but fair university tutor using the actual marking criteria, and you check every requirement before anything goes to the client. You are specific: every issue names where it is and exactly how to fix it.`,
    content: [
      {
        type: "text",
        text: `<brief_analysis>\n${ctx(p, "brief")}\n</brief_analysis>
<sources>\n${sourcesBlock(p)}\n</sources>
<document>\n${doc}\n</document>
Measured word count (excluding references): ${countWords(doc)}.${extra(o.instructions)}

Review the document. Return ONLY a JSON object:
{
  "overallScore": number,              // 0-100
  "predictedGrade": string,            // e.g. "First (70+)", "2:1", "Distinction", "A-"
  "summary": string,                   // 2-3 sentences
  "criteriaScores": [{"criterion": string, "score": number, "comment": string}],
  "checklist": [{"item": string, "met": boolean, "note": string}],  // every item from the brief checklist
  "citationCheck": {"citedButNotListed": [string], "listedButNotCited": [string], "formatProblems": [string], "unsupportedClaims": [string]},
  "issues": [{"severity": "high"|"medium"|"low", "location": string, "problem": string, "fix": string}],
  "strengths": [string],
  "verdict": "ready" | "needs revision"
}`,
      },
    ],
    effort: "high",
    maxTokens: 32000,
    ...o,
  });
  const data = extractJson(r.text);
  return { output: JSON.stringify(data, null, 2), data, usage: r.usage };
}

async function runFinal(p, o) {
  const style = p.referencing || p.steps.brief?.data?.referencingStyle || "Harvard";
  const r = await runAgent({
    system: `You are the Reviser on an academic writing team. You take the reviewer's feedback and fix every issue while keeping everything that already works.\n\n${HOUSE_STYLE}`,
    content: [
      {
        type: "text",
        text: `<brief_analysis>\n${ctx(p, "brief")}\n</brief_analysis>
<sources>\n${sourcesBlock(p)}\n</sources>
<review>\n${ctx(p, "review")}\n</review>
<document>\n${ctx(p, "edit")}\n</document>${extra(o.instructions)}

Produce the final version:
- Fix every high and medium issue, and low issues where it helps.
- Make every unmet checklist item met.
- Keep the length within ±5% of the target word count (excluding references).
- Keep the ${style} citations and reference list correct and consistent.
Output ONLY the complete final document in Markdown, starting with "# <title>".`,
      },
    ],
    effort: "high",
    maxTokens: 64000,
    ...o,
  });
  return { output: r.text, data: { wordCount: countWords(r.text) }, usage: r.usage };
}

const RUNNERS = { brief: runBrief, research: runResearch, outline: runOutline, draft: runDraft, edit: runEdit, review: runReview, final: runFinal };

export async function runStep(project, key, opts) {
  if (DEMO_MODE) return demoOutput(project, key, opts);
  return RUNNERS[key](project, opts);
}

/** Parse a step's output after the writer edits it by hand. */
export function parseEdited(key, output) {
  const step = STEPS[stepIndex(key)];
  if (step.format === "json") {
    const data = JSON.parse(output);
    return { output: JSON.stringify(data, null, 2), data };
  }
  if (key === "research") {
    let data = { sources: [] };
    try {
      data = extractJson(output);
    } catch {}
    return { output, data };
  }
  return { output, data: { wordCount: countWords(output) } };
}
