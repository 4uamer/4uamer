// Demo mode: canned outputs so the full workflow can be tried without an API key.
import { countWords } from "./agents.js";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function stream(text, onText) {
  for (const chunk of text.match(/[\s\S]{1,60}/g) || []) {
    onText?.(chunk);
    await wait(15);
  }
}

const para = (topic) =>
  `Demo paragraph about ${topic}. In real mode this is written by a Claude agent from the research notes, with in-text citations such as (Smith, 2021) and (World Health Organization, 2023). It makes a point, supports it with evidence and links it back to the question.`;

export async function demoOutput(p, key, { onText, onLog }) {
  const title = p.title || "Demo assignment";
  const words = Number(p.wordCount) || 1500;
  const usage = { input: 0, output: 0 };
  onLog?.("DEMO MODE — no API key set, showing sample output.");
  await wait(400);

  if (key === "brief") {
    const data = {
      title,
      assignmentType: p.type || "Essay",
      centralQuestion: `To what extent does ${title.toLowerCase()} matter, and why?`,
      academicLevel: p.level || "Undergraduate Year 2",
      wordCount: words,
      referencingStyle: p.referencing || "Harvard",
      learningOutcomes: ["Critically evaluate evidence", "Apply relevant theory", "Communicate a clear argument"],
      markingCriteria: [
        { criterion: "Knowledge and understanding", weight: "30%", whatGoodLooksLike: "Accurate, well-sourced coverage" },
        { criterion: "Critical analysis", weight: "40%", whatGoodLooksLike: "Weighs competing evidence" },
        { criterion: "Structure and referencing", weight: "30%", whatGoodLooksLike: "Logical flow, correct citations" },
      ],
      requiredElements: ["Introduction", "At least 10 academic sources", "Conclusion"],
      constraints: ["Sources from the last 10 years preferred"],
      researchQuestions: ["What does current evidence say?", "What are the main debates?", "What are the implications?"],
      searchKeywords: [title, "systematic review", "policy"],
      ambiguities: ["Brief does not say whether headings are allowed — assumed yes."],
      checklist: [`${words} words ±10%`, "Harvard referencing", "10+ sources", "Clear thesis in introduction"],
    };
    const output = JSON.stringify(data, null, 2);
    await stream(output, onText);
    return { output, data, usage };
  }

  if (key === "research") {
    for (const q of ["systematic review", "policy report", "critique"]) {
      onLog?.(`Searched: “${title} ${q}”`);
      await wait(300);
    }
    const sources = Array.from({ length: 6 }, (_, i) => ({
      id: `S${i + 1}`,
      authors: ["Smith, J.", "Patel, R.", "World Health Organization", "Garcia, L. and Chen, M.", "OECD", "Brown, K."][i],
      year: String(2018 + i),
      title: `Sample source ${i + 1} on ${title}`,
      publisher: "Demo Journal",
      type: i % 2 ? "report" : "journal article",
      url: `https://example.org/source-${i + 1}`,
      doi: "",
      keyPoints: ["Key finding one", "Key finding two"],
      useFor: "Background and evidence",
    }));
    const output = `## Key findings\n### What does current evidence say?\nDemo notes citing [S1] and [S2].\n### What are the main debates?\nDemo notes citing [S3] and [S4].\n\n## Theories and models to use\n- Demo theory [S5]\n\n## Counter-arguments and limitations\n- Demo limitation [S6]\n\n## Gaps or warnings for the writer\n- Demo mode: these are placeholder sources, not real ones.\n\n\`\`\`json\n${JSON.stringify({ sources }, null, 2)}\n\`\`\``;
    await stream(output, onText);
    return { output, data: { sources, searchResults: [] }, usage };
  }

  if (key === "outline") {
    const heads = ["Introduction", "Background and key concepts", "Critical analysis of the evidence", "Implications", "Conclusion"];
    const split = [0.1, 0.2, 0.35, 0.25, 0.1];
    const data = {
      title,
      thesis: `Demo thesis: ${title} matters, but its impact depends on context.`,
      approach: "Sets out the concepts, weighs the evidence, then draws implications.",
      sections: heads.map((h, i) => ({
        id: String(i + 1),
        heading: h,
        wordTarget: Math.round(words * split[i]),
        purpose: `Demo purpose for ${h}`,
        keyPoints: ["Point A", "Point B"],
        sourceIds: [`S${i + 1}`],
        criteriaCovered: ["Critical analysis"],
      })),
    };
    const output = JSON.stringify(data, null, 2);
    await stream(output, onText);
    return { output, data, usage };
  }

  if (key === "draft") {
    const secs = p.steps.outline?.data?.sections || [];
    const parts = [];
    for (const [i, s] of secs.entries()) {
      onLog?.(`Writer ${(i % 3) + 1} started section ${i + 1}: ${s.heading}`);
      await wait(250);
      parts.push(`## ${s.heading}\n\n${para(s.heading)}\n\n${para(s.heading + " (continued)")}`);
      onLog?.(`Writer ${(i % 3) + 1} finished section ${i + 1}`);
    }
    const output = parts.join("\n\n");
    return { output, data: { wordCount: countWords(output) }, usage };
  }

  if (key === "edit" || key === "final") {
    const body = p.steps.draft?.output || "";
    const refs = (p.steps.research?.data?.sources || []).map((s) => `${s.authors} (${s.year}) *${s.title}*. ${s.publisher}. Available at: ${s.url}`).join("\n\n");
    const output = `# ${title}${key === "final" ? "" : " (edited)"}\n\n${body}\n\n## References\n\n${refs}`;
    await stream(output, onText);
    return { output, data: { wordCount: countWords(output) }, usage };
  }

  if (key === "review") {
    const data = {
      overallScore: 68,
      predictedGrade: "2:1 (60-69)",
      summary: "Demo review. A sound structure, but the analysis needs more depth and the word count is short.",
      criteriaScores: [
        { criterion: "Knowledge and understanding", score: 70, comment: "Good coverage." },
        { criterion: "Critical analysis", score: 62, comment: "More evaluation of evidence needed." },
        { criterion: "Structure and referencing", score: 72, comment: "Clear and consistent." },
      ],
      checklist: [
        { item: "Word count ±10%", met: false, note: "Demo text is short." },
        { item: "Harvard referencing", met: true, note: "" },
      ],
      citationCheck: { citedButNotListed: [], listedButNotCited: [], formatProblems: [], unsupportedClaims: [] },
      issues: [
        { severity: "high", location: "Critical analysis", problem: "Describes rather than evaluates.", fix: "Compare the strength of the studies." },
        { severity: "low", location: "Conclusion", problem: "Slightly repetitive.", fix: "Tighten the final paragraph." },
      ],
      strengths: ["Clear structure", "Good source spread"],
      verdict: "needs revision",
    };
    const output = JSON.stringify(data, null, 2);
    await stream(output, onText);
    return { output, data, usage };
  }
  throw new Error(`Unknown step ${key}`);
}
