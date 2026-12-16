import express from "express";
import multer from "multer";
import mammoth from "mammoth";
import path from "node:path";
import { listProjects, getProject, saveProject, deleteProject, newId } from "./store.js";
import { STEPS, stepIndex, runStep, parseEdited, countWords } from "./agents.js";
import { markdownToDocx } from "./export.js";
import { DEMO_MODE, MODEL } from "./llm.js";

const app = express();
app.use(express.json({ limit: "10mb" }));
app.use(express.static(path.resolve("public")));
app.use("/vendor/marked", express.static(path.resolve("node_modules/marked/lib")));

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024, files: 10 } });

// ---------- live progress (Server-Sent Events) ----------
const listeners = new Map(); // projectId -> Set(res)
const running = new Map(); // projectId -> { key, controller, text, log }

function emit(id, event) {
  for (const res of listeners.get(id) || []) res.write(`data: ${JSON.stringify(event)}\n\n`);
}

app.get("/api/projects/:id/events", (req, res) => {
  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
  res.flushHeaders();
  const id = req.params.id;
  if (!listeners.has(id)) listeners.set(id, new Set());
  listeners.get(id).add(res);
  const r = running.get(id);
  if (r) res.write(`data: ${JSON.stringify({ type: "resume", step: r.key, text: r.text, log: r.log })}\n\n`);
  const ping = setInterval(() => res.write(": ping\n\n"), 20000);
  req.on("close", () => {
    clearInterval(ping);
    listeners.get(id)?.delete(res);
  });
});

// ---------- helpers ----------
function blankSteps() {
  return Object.fromEntries(STEPS.map((s) => [s.key, { status: "pending", output: "", data: null, log: [], runs: 0 }]));
}

function publicProject(p) {
  return { ...p, files: (p.files || []).map(({ name, kind, size }) => ({ name, kind, size })), running: running.get(p.id)?.key || null };
}

function load(req, res) {
  const p = getProject(req.params.id);
  if (!p) res.status(404).json({ error: "Project not found" });
  return p;
}

function canRun(p, key) {
  const i = stepIndex(key);
  if (i < 0) return "Unknown step";
  if (running.has(p.id)) return "Another agent is already working on this project.";
  if (i > 0 && p.steps[STEPS[i - 1].key].status !== "approved") return `Approve "${STEPS[i - 1].name}" first.`;
  return null;
}

function markLaterOutdated(p, key) {
  for (const s of STEPS.slice(stepIndex(key) + 1)) {
    if (["done", "approved"].includes(p.steps[s.key].status)) p.steps[s.key].outdated = true;
  }
}

async function execute(projectId, key, instructions) {
  const controller = new AbortController();
  const live = { key, controller, text: "", log: [] };
  running.set(projectId, live);

  let p = getProject(projectId);
  const step = p.steps[key];
  Object.assign(step, { status: "running", error: null, startedAt: new Date().toISOString(), log: [], instructions: instructions || "" });
  if (p.status === "New") p.status = "In progress";
  saveProject(p);
  emit(projectId, { type: "status", step: key, status: "running" });

  const onText = (t) => {
    live.text += t;
    emit(projectId, { type: "text", step: key, text: t });
  };
  const onLog = (msg) => {
    const line = `${new Date().toLocaleTimeString()}  ${msg}`;
    live.log.push(line);
    emit(projectId, { type: "log", step: key, msg: line });
  };

  try {
    onLog(`${STEPS[stepIndex(key)].name} started`);
    const result = await runStep(p, key, { instructions, onText, onLog, signal: controller.signal });
    p = getProject(projectId);
    Object.assign(p.steps[key], {
      status: "done",
      output: result.output,
      data: result.data,
      usage: result.usage,
      outdated: false,
      finishedAt: new Date().toISOString(),
      runs: (p.steps[key].runs || 0) + 1,
    });
    p.usage = { input: (p.usage?.input || 0) + result.usage.input, output: (p.usage?.output || 0) + result.usage.output };
    onLog("Finished. Review the output, edit if needed, then approve.");
    markLaterOutdated(p, key);
  } catch (err) {
    p = getProject(projectId);
    const aborted = controller.signal.aborted;
    // Keep any earlier output so the writer can still approve it.
    p.steps[key].status = aborted ? (p.steps[key].output ? "done" : "pending") : "error";
    p.steps[key].error = aborted ? "Stopped by you." : err.message;
    onLog(aborted ? "Stopped." : `Error: ${err.message}`);
    console.error(`[${projectId}/${key}]`, err);
  } finally {
    p.steps[key].log = live.log;
    saveProject(p);
    running.delete(projectId);
    emit(projectId, { type: "status", step: key, status: p.steps[key].status, error: p.steps[key].error });
  }
  return getProject(projectId).steps[key].status;
}

// ---------- routes ----------
app.get("/api/config", (req, res) => res.json({ demo: DEMO_MODE, model: MODEL, steps: STEPS }));

app.get("/api/projects", (req, res) => {
  const list = listProjects().map((p) => ({
    id: p.id,
    title: p.title,
    client: p.client,
    subject: p.subject,
    deadline: p.deadline,
    price: p.price,
    paid: p.paid,
    status: p.status,
    wordCount: p.wordCount,
    createdAt: p.createdAt,
    progress: STEPS.filter((s) => p.steps[s.key].status === "approved").length,
    running: running.get(p.id)?.key || null,
  }));
  res.json(list);
});

app.post("/api/projects", upload.array("files"), async (req, res) => {
  try {
    const b = req.body;
    const files = [];
    for (const f of req.files || []) {
      const ext = path.extname(f.originalname).toLowerCase();
      if (ext === ".pdf") files.push({ name: f.originalname, kind: "pdf", size: f.size, data: f.buffer.toString("base64") });
      else if (ext === ".docx") files.push({ name: f.originalname, kind: "text", size: f.size, text: (await mammoth.extractRawText({ buffer: f.buffer })).value });
      else if ([".txt", ".md", ".csv"].includes(ext)) files.push({ name: f.originalname, kind: "text", size: f.size, text: f.buffer.toString("utf8") });
      else return res.status(400).json({ error: `${f.originalname}: only PDF, DOCX, TXT, MD and CSV files are supported.` });
    }
    const p = saveProject({
      id: newId(),
      createdAt: new Date().toISOString(),
      status: "New",
      title: b.title || "Untitled assignment",
      client: b.client || "",
      subject: b.subject || "",
      level: b.level || "",
      type: b.type || "",
      wordCount: Number(b.wordCount) || null,
      referencing: b.referencing || "",
      language: b.language || "UK English",
      minSources: Number(b.minSources) || 10,
      deadline: b.deadline || "",
      price: b.price || "",
      paid: false,
      notes: b.notes || "",
      brief: b.brief || "",
      rubric: b.rubric || "",
      files,
      steps: blankSteps(),
      usage: { input: 0, output: 0 },
    });
    res.json(publicProject(p));
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get("/api/projects/:id", (req, res) => {
  const p = load(req, res);
  if (p) res.json(publicProject(p));
});

const EDITABLE = ["title", "client", "subject", "level", "type", "wordCount", "referencing", "language", "minSources", "deadline", "price", "paid", "notes", "status", "brief", "rubric"];
app.patch("/api/projects/:id", (req, res) => {
  const p = load(req, res);
  if (!p) return;
  for (const k of EDITABLE) if (k in req.body) p[k] = req.body[k];
  res.json(publicProject(saveProject(p)));
});

app.delete("/api/projects/:id", (req, res) => {
  running.get(req.params.id)?.controller.abort();
  deleteProject(req.params.id);
  res.json({ ok: true });
});

app.post("/api/projects/:id/steps/:key/run", (req, res) => {
  const p = load(req, res);
  if (!p) return;
  const why = canRun(p, req.params.key);
  if (why) return res.status(409).json({ error: why });
  execute(p.id, req.params.key, req.body?.instructions);
  res.json({ ok: true });
});

app.post("/api/projects/:id/steps/:key/stop", (req, res) => {
  running.get(req.params.id)?.controller.abort();
  res.json({ ok: true });
});

app.put("/api/projects/:id/steps/:key", (req, res) => {
  const p = load(req, res);
  if (!p) return;
  const key = req.params.key;
  if (running.get(p.id)?.key === key) return res.status(409).json({ error: "Wait for the agent to finish." });
  try {
    const parsed = parseEdited(key, String(req.body.output ?? ""));
    Object.assign(p.steps[key], parsed, { status: p.steps[key].status === "approved" ? "approved" : "done", edited: true, error: null });
    markLaterOutdated(p, key);
    res.json(publicProject(saveProject(p)));
  } catch (e) {
    res.status(400).json({ error: `Could not save: ${e.message}` });
  }
});

app.post("/api/projects/:id/steps/:key/approve", (req, res) => {
  const p = load(req, res);
  if (!p) return;
  const key = req.params.key;
  if (!p.steps[key]?.output) return res.status(409).json({ error: "Nothing to approve yet." });
  p.steps[key].status = "approved";
  p.steps[key].outdated = false;
  if (key === "final") p.status = "Ready";
  res.json(publicProject(saveProject(p)));
});

// Autopilot: run and auto-approve every remaining step in order.
app.post("/api/projects/:id/autopilot", async (req, res) => {
  const p = load(req, res);
  if (!p) return;
  if (running.has(p.id)) return res.status(409).json({ error: "An agent is already running." });
  res.json({ ok: true });
  for (const s of STEPS) {
    const cur = getProject(p.id);
    if (!cur) return;
    if (cur.steps[s.key].status === "approved" && !cur.steps[s.key].outdated) continue;
    if (cur.steps[s.key].status !== "done" || cur.steps[s.key].outdated) {
      const status = await execute(p.id, s.key, cur.steps[s.key].instructions);
      if (status !== "done") return emit(p.id, { type: "autopilot", done: false });
    }
    const after = getProject(p.id);
    after.steps[s.key].status = "approved";
    after.steps[s.key].outdated = false;
    if (s.key === "final") after.status = "Ready";
    saveProject(after);
    emit(p.id, { type: "status", step: s.key, status: "approved" });
  }
  emit(p.id, { type: "autopilot", done: true });
});

app.get("/api/projects/:id/export", async (req, res) => {
  const p = load(req, res);
  if (!p) return;
  const md = p.steps.final.output || p.steps.edit.output || p.steps.draft.output;
  if (!md) return res.status(409).json({ error: "No document to export yet." });
  const name = (p.title || "assignment").replace(/[^\w\- ]+/g, "").trim().slice(0, 60) || "assignment";
  if (req.query.format === "md") {
    res.set({ "Content-Type": "text/markdown; charset=utf-8", "Content-Disposition": `attachment; filename="${name}.md"` });
    return res.send(md);
  }
  const buf = await markdownToDocx(md, { title: p.title, font: req.query.font || "Arial", spacing: Number(req.query.spacing) || 1.5 });
  res.set({
    "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "Content-Disposition": `attachment; filename="${name}.docx"`,
  });
  res.send(buf);
});

app.get("/api/wordcount", (req, res) => res.json({ words: countWords(String(req.query.text || "")) }));

// Steps left "running" by a crash or restart can't still be running.
for (const p of listProjects()) {
  let changed = false;
  for (const s of STEPS) {
    if (p.steps[s.key].status === "running") {
      p.steps[s.key].status = p.steps[s.key].output ? "done" : "error";
      p.steps[s.key].error = "Interrupted (server restarted). Run it again.";
      changed = true;
    }
  }
  if (changed) saveProject(p);
}

const PORT = Number(process.env.PORT) || 3000;
app.listen(PORT, () => {
  console.log(`Assignment Studio running at http://localhost:${PORT}`);
  console.log(DEMO_MODE ? "DEMO MODE: no ANTHROPIC_API_KEY found — agents return sample output." : `Using model ${MODEL}`);
});
