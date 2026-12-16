import { test } from "node:test";
import assert from "node:assert/strict";
process.env.DEMO_MODE = "1";
process.env.DATA_DIR = "/tmp/assignment-studio-test";
const { extractJson } = await import("../src/llm.js");
const { countWords, parseEdited } = await import("../src/agents.js");
const { markdownToDocx } = await import("../src/export.js");

test("extractJson reads fenced JSON after prose", () => {
  assert.deepEqual(extractJson('Notes here\n```json\n{"sources":[{"id":"S1"}]}\n```'), { sources: [{ id: "S1" }] });
  assert.deepEqual(extractJson('{"a":1}'), { a: 1 });
  assert.throws(() => extractJson("no json here"));
});

test("countWords ignores the reference list", () => {
  assert.equal(countWords("# Title\n\nOne two three.\n\n## References\n\nSmith (2020) Book."), 4);
});

test("parseEdited validates JSON steps and re-reads research sources", () => {
  assert.throws(() => parseEdited("brief", "{bad"));
  const r = parseEdited("research", 'notes\n```json\n{"sources":[{"id":"S1"}]}\n```');
  assert.equal(r.data.sources.length, 1);
});

test("markdownToDocx produces a Word file", async () => {
  const buf = await markdownToDocx("# T\n\nSome **bold** text.\n\n- a bullet\n\n## References\n\nSmith, J. (2020) *Book*.");
  assert.equal(buf.subarray(0, 2).toString(), "PK");
});
