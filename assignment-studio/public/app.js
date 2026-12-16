import { marked } from "/vendor/marked/marked.esm.js";

const $app = document.getElementById("app");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// Show any raw HTML in model output as text rather than running it.
marked.use({ renderer: { html: (t) => esc(t.text ?? t) } });
const md = (text) => marked.parse(text || "");

let CONFIG = { steps: [] };
let source = null; // EventSource for the open project

// ---------- utilities ----------
async function api(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: opts.body && !(opts.body instanceof FormData) ? { "Content-Type": "application/json" } : undefined,
    body: opts.body && !(opts.body instanceof FormData) ? JSON.stringify(opts.body) : opts.body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

function toast(msg, bad = false) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.className = "toast" + (bad ? " bad" : "");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.add("hidden"), 4000);
}

function timeLeft(deadline) {
  if (!deadline) return { text: "No deadline", cls: "" };
  const ms = new Date(deadline) - new Date();
  const h = Math.round(ms / 36e5);
  if (ms < 0) return { text: `Overdue ${Math.abs(h)}h`, cls: "bad" };
  if (h < 24) return { text: `${h}h left`, cls: "bad" };
  if (h < 72) return { text: `${Math.round(h / 24)}d ${h % 24}h left`, cls: "warn" };
  return { text: `${Math.round(h / 24)} days left`, cls: "" };
}

const STATUS_CLS = { New: "info", "In progress": "warn", Ready: "ok", Delivered: "", Cancelled: "bad" };
const STEP_LABEL = { pending: "Not started", running: "Working…", done: "Needs your review", approved: "Approved", error: "Error" };

// ---------- router ----------
async function route() {
  if (source) { source.close(); source = null; }
  const h = location.hash || "#/";
  try {
    if (h === "#/new") return renderNew();
    const m = h.match(/^#\/p\/([a-f0-9]+)(?:\/(\w+))?/);
    if (m) return renderProject(m[1], m[2]);
    return renderDashboard();
  } catch (e) {
    $app.innerHTML = `<div class="card callout bad">${esc(e.message)}</div>`;
  }
}
window.addEventListener("hashchange", route);

// ---------- dashboard ----------
async function renderDashboard() {
  const list = await api("/api/projects");
  list.sort((a, b) => (a.deadline || "9999").localeCompare(b.deadline || "9999"));
  const active = list.filter((p) => !["Delivered", "Cancelled"].includes(p.status));
  const dueSoon = active.filter((p) => p.deadline && new Date(p.deadline) - new Date() < 48 * 36e5);
  const unpaid = list.filter((p) => !p.paid && p.status !== "Cancelled").reduce((s, p) => s + (parseFloat(p.price) || 0), 0);
  const total = CONFIG.steps.length;

  $app.innerHTML = `
    <div class="stats">
      <div class="card stat"><div class="num">${active.length}</div><div class="label">Active orders</div></div>
      <div class="card stat"><div class="num" style="color:var(--bad)">${dueSoon.length}</div><div class="label">Due within 48 hours</div></div>
      <div class="card stat"><div class="num" style="color:var(--ok)">${list.filter((p) => p.status === "Ready").length}</div><div class="label">Ready to deliver</div></div>
      <div class="card stat"><div class="num">${unpaid.toFixed(2)}</div><div class="label">Unpaid (sum of prices)</div></div>
    </div>
    <div class="card">
      <div class="row"><h2>Orders</h2><span class="spacer"></span><a href="#/new" class="btn primary">+ New order</a></div>
      ${
        list.length
          ? `<table>
        <thead><tr><th>Assignment</th><th>Client</th><th>Deadline</th><th>Progress</th><th>Status</th><th>Price</th></tr></thead>
        <tbody>${list
          .map((p) => {
            const tl = timeLeft(p.deadline);
            return `<tr class="clickable" data-id="${p.id}">
              <td><b>${esc(p.title)}</b><div class="small muted">${esc(p.subject || "")} ${p.wordCount ? "· " + p.wordCount + " words" : ""}</div></td>
              <td>${esc(p.client || "—")}</td>
              <td>${p.deadline ? new Date(p.deadline).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "—"}<div><span class="badge ${tl.cls}">${tl.text}</span></div></td>
              <td><div class="progress"><div style="width:${(p.progress / total) * 100}%"></div></div><div class="small muted">${p.running ? "Agent working…" : `${p.progress}/${total} steps`}</div></td>
              <td><span class="badge ${STATUS_CLS[p.status] || ""}">${esc(p.status)}</span></td>
              <td>${esc(p.price || "—")} ${p.paid ? '<span class="badge ok">Paid</span>' : p.price ? '<span class="badge">Unpaid</span>' : ""}</td>
            </tr>`;
          })
          .join("")}</tbody></table>`
          : `<div class="empty"><h3>No orders yet</h3><p>Create your first order to start the agent team.</p><a href="#/new" class="btn primary">+ New order</a></div>`
      }
    </div>`;
  $app.querySelectorAll("tr[data-id]").forEach((tr) => tr.addEventListener("click", () => (location.hash = `#/p/${tr.dataset.id}`)));
}

// ---------- new order ----------
function renderNew() {
  $app.innerHTML = `
    <div class="card">
      <h1>New order</h1>
      <p class="muted">Fill in what you know. The Brief Analyst reads everything, including attached files, and fills the gaps.</p>
      <form class="grid" id="newForm">
        <label class="full">Assignment title / topic *<input name="title" required placeholder="e.g. The impact of social media on adolescent mental health" /></label>
        <label>Client name<input name="client" placeholder="Student or reference" /></label>
        <label>Subject / module<input name="subject" placeholder="e.g. Psychology, PSY201" /></label>
        <label>Academic level
          <select name="level"><option>Undergraduate Year 1</option><option selected>Undergraduate Year 2</option><option>Undergraduate Year 3 / Final year</option><option>Master's</option><option>PhD</option><option>A-Level / College</option><option>High school</option></select></label>
        <label>Assignment type
          <select name="type"><option>Essay</option><option>Report</option><option>Literature review</option><option>Case study</option><option>Reflective essay</option><option>Research proposal</option><option>Dissertation chapter</option><option>Critical analysis</option><option>Other</option></select></label>
        <label>Word count<input name="wordCount" type="number" min="100" step="50" placeholder="2000" /></label>
        <label>Referencing style
          <select name="referencing"><option>Harvard</option><option>APA 7th</option><option>MLA 9th</option><option>Chicago</option><option>OSCOLA</option><option>IEEE</option><option>Vancouver</option></select></label>
        <label>English variety<select name="language"><option>UK English</option><option>US English</option><option>Australian English</option></select></label>
        <label>Minimum sources<input name="minSources" type="number" min="3" max="40" value="10" /></label>
        <label>Deadline<input name="deadline" type="datetime-local" /></label>
        <label>Price<input name="price" placeholder="e.g. 120" /></label>
        <label class="full">Assignment brief / question <span class="hint">Paste the full brief, including any small print.</span><textarea name="brief" rows="8"></textarea></label>
        <label class="full">Marking rubric / criteria <span class="hint">Optional, but it makes the review much sharper.</span><textarea name="rubric" rows="5"></textarea></label>
        <label class="full">Attach files <span class="hint">Brief, rubric, lecture slides, module handbook (PDF, DOCX, TXT).</span><input type="file" name="files" multiple accept=".pdf,.docx,.txt,.md,.csv" /></label>
        <label class="full">Private notes<textarea name="notes" rows="2" placeholder="Anything about the client or order (not sent to the agents)"></textarea></label>
        <div class="full row"><button class="btn primary" type="submit">Create order and open workflow →</button><a class="btn ghost" href="#/">Cancel</a></div>
      </form>
    </div>`;
  document.getElementById("newForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector("button[type=submit]");
    btn.disabled = true;
    try {
      const p = await api("/api/projects", { method: "POST", body: new FormData(e.target) });
      location.hash = `#/p/${p.id}/brief`;
    } catch (err) {
      toast(err.message, true);
      btn.disabled = false;
    }
  });
}

// ---------- project workflow ----------
let P = null; // current project
let selected = null; // selected step key
let editing = false;

async function renderProject(id, stepKey) {
  P = await api(`/api/projects/${id}`);
  const steps = CONFIG.steps;
  selected = stepKey || P.running || (steps.find((s) => P.steps[s.key].status !== "approved") || steps[steps.length - 1]).key;
  editing = false;
  drawProject();

  source = new EventSource(`/api/projects/${id}/events`);
  source.onmessage = async (e) => {
    const ev = JSON.parse(e.data);
    if (ev.type === "text" && ev.step === selected) appendLive(ev.text);
    if (ev.type === "log" && ev.step === selected) appendLog(ev.msg);
    if (ev.type === "resume" && ev.step === selected) {
      appendLive(ev.text);
      ev.log.forEach(appendLog);
    }
    if (ev.type === "status") {
      P = await api(`/api/projects/${id}`);
      if (ev.status === "running") selected = ev.step;
      if (ev.status === "error") toast(ev.error || "The agent hit an error.", true);
      if (!editing) drawProject();
      else drawStepper();
    }
    if (ev.type === "autopilot") toast(ev.done ? "Autopilot finished: the final document is ready." : "Autopilot stopped. Check the highlighted step.", !ev.done);
  };
}

function appendLive(t) {
  const el = document.getElementById("live");
  if (!el) return;
  el.classList.remove("hidden");
  el.textContent += t;
  el.scrollTop = el.scrollHeight;
}
function appendLog(line) {
  const el = document.getElementById("log");
  if (!el) return;
  el.classList.remove("hidden");
  el.textContent += (el.textContent ? "\n" : "") + line;
  el.scrollTop = el.scrollHeight;
}

function drawProject() {
  const tl = timeLeft(P.deadline);
  const approved = CONFIG.steps.filter((s) => P.steps[s.key].status === "approved").length;
  const hasDoc = P.steps.final.output || P.steps.edit.output || P.steps.draft.output;
  $app.innerHTML = `
    <div class="project-head">
      <div>
        <h1>${esc(P.title)}</h1>
        <div class="meta">${[P.client || "No client", P.subject, P.level, P.wordCount ? P.wordCount + " words" : "word count from brief", P.referencing].filter(Boolean).map(esc).join(" · ")}
          · <span class="badge ${tl.cls}">${tl.text}</span></div>
      </div>
      <span class="spacer"></span>
      <div class="row">
        <select id="status">${["New", "In progress", "Ready", "Delivered", "Cancelled"].map((s) => `<option ${s === P.status ? "selected" : ""}>${s}</option>`).join("")}</select>
        <button class="btn" id="autopilot" ${P.running ? "disabled" : ""} title="Run and auto-approve every remaining step">⚡ Autopilot</button>
        <a class="btn ${hasDoc ? "" : "hidden"}" href="/api/projects/${P.id}/export?format=md">⬇ Markdown</a>
        <a class="btn primary ${hasDoc ? "" : "hidden"}" href="/api/projects/${P.id}/export?format=docx">⬇ Word (.docx)</a>
      </div>
    </div>
    <details class="order card">
      <summary>Order details, brief and payment</summary>
      <form class="grid" id="orderForm" style="margin-top:1rem">
        <label>Title<input name="title" value="${esc(P.title)}" /></label>
        <label>Client<input name="client" value="${esc(P.client)}" /></label>
        <label>Subject<input name="subject" value="${esc(P.subject)}" /></label>
        <label>Word count<input name="wordCount" type="number" value="${esc(P.wordCount || "")}" /></label>
        <label>Referencing<input name="referencing" value="${esc(P.referencing)}" /></label>
        <label>Deadline<input name="deadline" type="datetime-local" value="${esc(P.deadline)}" /></label>
        <label>Price<input name="price" value="${esc(P.price)}" /></label>
        <label>Paid<select name="paid"><option value="false">No</option><option value="true" ${P.paid ? "selected" : ""}>Yes</option></select></label>
        <label class="full">Brief<textarea name="brief" rows="6">${esc(P.brief)}</textarea></label>
        <label class="full">Rubric<textarea name="rubric" rows="4">${esc(P.rubric)}</textarea></label>
        <label class="full">Private notes<textarea name="notes" rows="2">${esc(P.notes)}</textarea></label>
        <div class="full small muted">Files: ${P.files.map((f) => esc(f.name)).join(", ") || "none"}</div>
        <div class="full row"><button class="btn primary">Save details</button><span class="spacer"></span><button type="button" class="btn danger" id="delete">Delete order</button></div>
      </form>
    </details>
    <div class="layout">
      <div class="card stepper" id="stepper"></div>
      <div class="card panel" id="panel"></div>
    </div>
    <p class="small muted">Progress: ${approved}/${CONFIG.steps.length} steps approved · Tokens used: ${((P.usage?.input || 0) + (P.usage?.output || 0)).toLocaleString()}</p>`;

  document.getElementById("status").onchange = (e) => patch({ status: e.target.value });
  document.getElementById("autopilot").onclick = async () => {
    if (!confirm("Autopilot runs every remaining agent and approves each output automatically. You can still edit and re-run any step afterwards. Start?")) return;
    try {
      await api(`/api/projects/${P.id}/autopilot`, { method: "POST" });
      toast("Autopilot started");
    } catch (e) {
      toast(e.message, true);
    }
  };
  document.getElementById("orderForm").onsubmit = async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    d.paid = d.paid === "true";
    d.wordCount = Number(d.wordCount) || null;
    await patch(d);
    toast("Saved");
  };
  document.getElementById("delete").onclick = async () => {
    if (!confirm(`Delete "${P.title}" and all its work? This cannot be undone.`)) return;
    await api(`/api/projects/${P.id}`, { method: "DELETE" });
    location.hash = "#/";
  };
  drawStepper();
  drawPanel();
}

async function patch(body) {
  P = await api(`/api/projects/${P.id}`, { method: "PATCH", body });
  drawProject();
}

function drawStepper() {
  const el = document.getElementById("stepper");
  if (!el) return;
  el.innerHTML = `<ol>${CONFIG.steps
    .map((s, i) => {
      const st = P.steps[s.key];
      return `<li class="step-item ${st.status} ${s.key === selected ? "active" : ""}" data-key="${s.key}">
        <span class="step-num">${st.status === "approved" ? "✓" : i + 1}</span>
        <div><div class="t">${s.name}</div><div class="s">${STEP_LABEL[st.status]}${st.outdated ? " · outdated" : ""}</div></div>
      </li>`;
    })
    .join("")}</ol>`;
  el.querySelectorAll(".step-item").forEach((li) =>
    li.addEventListener("click", () => {
      selected = li.dataset.key;
      editing = false;
      history.replaceState(null, "", `#/p/${P.id}/${selected}`);
      drawStepper();
      drawPanel();
    })
  );
}

function drawPanel() {
  const el = document.getElementById("panel");
  const idx = CONFIG.steps.findIndex((s) => s.key === selected);
  const step = CONFIG.steps[idx];
  const st = P.steps[selected];
  const prev = idx > 0 ? P.steps[CONFIG.steps[idx - 1].key] : null;
  const locked = prev && prev.status !== "approved";
  const isRunning = P.running === selected;
  const busy = !!P.running;
  const next = CONFIG.steps[idx + 1];

  el.innerHTML = `
    <h2><span class="step-num" style="display:inline-grid;width:30px;height:30px;border-radius:50%;place-items:center;background:var(--brand-soft);color:var(--brand)">${idx + 1}</span>
      ${step.name} <span class="badge ${{ approved: "ok", done: "info", running: "warn", error: "bad" }[st.status] || ""}">${STEP_LABEL[st.status]}</span></h2>
    <p class="muted">${step.summary}</p>
    ${locked ? `<div class="callout warn">Approve <b>${CONFIG.steps[idx - 1].name}</b> first. Each agent builds on the approved work before it.</div>` : ""}
    ${st.outdated ? `<div class="callout warn">An earlier step changed after this ran. Re-run to bring it up to date, or approve it as it is.</div>` : ""}
    ${st.error ? `<div class="callout bad">${esc(st.error)}</div>` : ""}
    <label>Extra instructions for this agent <span class="hint">Optional. e.g. "Focus on UK sources", "Use a more critical tone", "Add a section on ethics".</span>
      <textarea id="instructions" rows="2" ${isRunning ? "disabled" : ""}>${esc(st.instructions || "")}</textarea></label>
    <div class="row" style="margin-top:.7rem">
      ${
        isRunning
          ? `<button class="btn danger" id="stop">■ Stop</button><span class="muted">The agent is working. You can leave this page; it keeps running.</span>`
          : `<button class="btn primary" id="run" ${locked || busy ? "disabled" : ""}>${st.output ? "↻ Re-run agent" : "▶ Run agent"}</button>`
      }
      <span class="spacer"></span>
      ${st.output && !isRunning ? `<button class="btn" id="edit">${editing ? "Cancel edit" : "✎ Edit output"}</button>` : ""}
      ${
        st.output && !isRunning && st.status !== "approved"
          ? `<button class="btn ok" id="approve">✓ Approve${next ? " & continue" : ""}</button>`
          : st.status === "approved" && next
            ? `<button class="btn" id="goNext">Next: ${next.name} →</button>`
            : ""
      }
    </div>
    <pre id="log" class="log ${isRunning || st.log?.length ? "" : "hidden"}" style="margin-top:1rem">${esc((st.log || []).join("\n"))}</pre>
    <pre id="live" class="live ${isRunning ? "" : "hidden"}" style="margin-top:.7rem"></pre>
    <div class="output" id="output">${isRunning ? "" : renderOutput(selected, st)}</div>`;

  el.querySelector("#run")?.addEventListener("click", async () => {
    try {
      await api(`/api/projects/${P.id}/steps/${selected}/run`, { method: "POST", body: { instructions: document.getElementById("instructions").value } });
    } catch (e) {
      toast(e.message, true);
    }
  });
  el.querySelector("#stop")?.addEventListener("click", () => api(`/api/projects/${P.id}/steps/${selected}/stop`, { method: "POST" }));
  el.querySelector("#approve")?.addEventListener("click", async () => {
    P = await api(`/api/projects/${P.id}/steps/${selected}/approve`, { method: "POST" });
    if (next) selected = next.key;
    toast(next ? `Approved. Next up: ${next.name}` : "Final version approved. Download it from the top of the page.");
    drawProject();
  });
  el.querySelector("#goNext")?.addEventListener("click", () => {
    selected = next.key;
    drawStepper();
    drawPanel();
  });
  el.querySelector("#edit")?.addEventListener("click", () => {
    editing = !editing;
    drawPanel();
  });
  el.querySelector("#saveEdit")?.addEventListener("click", async () => {
    try {
      P = await api(`/api/projects/${P.id}/steps/${selected}`, { method: "PUT", body: { output: document.getElementById("editor").value } });
      editing = false;
      toast("Saved your edits");
      drawProject();
    } catch (e) {
      toast(e.message, true);
    }
  });
}

// ---------- output renderers ----------
function renderOutput(key, st) {
  if (!st.output) return `<div class="empty">No output yet. Press <b>Run agent</b> to start.</div>`;
  if (editing) {
    const fmt = CONFIG.steps.find((s) => s.key === key).format;
    return `<p class="small muted">${fmt === "json" ? "This step is structured data (JSON). Keep the format valid." : "Markdown: # headings, **bold**, *italic*, - bullets."}</p>
      <textarea id="editor" class="editor">${esc(st.output)}</textarea>
      <div class="row" style="margin-top:.5rem"><button class="btn primary" id="saveEdit">Save edits</button></div>`;
  }
  const d = st.data || {};
  try {
    if (key === "brief") return renderBrief(d);
    if (key === "outline") return renderOutline(d);
    if (key === "review") return renderReview(d);
    if (key === "research") return renderResearch(st);
  } catch {
    return `<pre class="live">${esc(st.output)}</pre>`;
  }
  return `<p class="small muted">${d.wordCount ? `<b>${d.wordCount.toLocaleString()}</b> words (excluding references)` : ""}${P.wordCount ? ` · target ${P.wordCount}` : ""}</p><div class="doc">${md(st.output)}</div>`;
}

const list = (a) => (a?.length ? `<ul class="tight">${a.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : '<span class="muted">—</span>');

function renderBrief(d) {
  return `
    <div class="callout"><b>Central question:</b> ${esc(d.centralQuestion)}</div>
    <dl class="kv">
      <dt>Working title</dt><dd>${esc(d.title)}</dd>
      <dt>Type</dt><dd>${esc(d.assignmentType)}</dd>
      <dt>Level</dt><dd>${esc(d.academicLevel)}</dd>
      <dt>Word count</dt><dd>${esc(d.wordCount)}</dd>
      <dt>Referencing</dt><dd>${esc(d.referencingStyle)}</dd>
    </dl>
    <h3>Marking criteria</h3>
    <table><thead><tr><th>Criterion</th><th>Weight</th><th>What good looks like</th></tr></thead>
      <tbody>${(d.markingCriteria || []).map((c) => `<tr><td>${esc(c.criterion)}</td><td>${esc(c.weight)}</td><td>${esc(c.whatGoodLooksLike)}</td></tr>`).join("")}</tbody></table>
    <h3 style="margin-top:1rem">Learning outcomes</h3>${list(d.learningOutcomes)}
    <h3>Required elements</h3>${list(d.requiredElements)}
    <h3>Constraints</h3>${list(d.constraints)}
    <h3>Research questions</h3>${list(d.researchQuestions)}
    <h3>Delivery checklist</h3>${list(d.checklist)}
    ${d.ambiguities?.length ? `<div class="callout warn"><b>Check with the client:</b>${list(d.ambiguities)}</div>` : ""}`;
}

function renderResearch(st) {
  const notes = st.output.replace(/```json[\s\S]*?```\s*$/m, "").replace(/```json[\s\S]*$/m, "");
  const sources = st.data?.sources || [];
  return `
    <h3>Sources found (${sources.length})</h3>
    ${
      sources.length
        ? `<table><thead><tr><th>#</th><th>Source</th><th>Use for</th></tr></thead><tbody>${sources
            .map(
              (s) => `<tr><td>${esc(s.id)}</td><td><b>${esc(s.authors)}</b> (${esc(s.year)}). ${esc(s.title)}. <i>${esc(s.publisher)}</i>
                ${s.url ? `<div class="small"><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.url)}</a></div>` : ""}</td><td class="small">${esc(s.useFor)}</td></tr>`
            )
            .join("")}</tbody></table>`
        : `<div class="callout warn">No structured source list was returned. Re-run, or add sources by editing the output.</div>`
    }
    <p class="small muted">Check a few links before delivery. The writers may cite only these sources.</p>
    <h3 style="margin-top:1rem">Research notes</h3><div class="doc">${md(notes)}</div>`;
}

function renderOutline(d) {
  const total = (d.sections || []).reduce((s, x) => s + (Number(x.wordTarget) || 0), 0);
  return `
    <div class="callout"><b>Thesis:</b> ${esc(d.thesis)}</div>
    <p>${esc(d.approach)}</p>
    <p class="small muted">${d.sections?.length || 0} sections · ${total.toLocaleString()} words planned</p>
    ${(d.sections || [])
      .map(
        (s, i) => `<div class="section-card"><span class="badge info wt">${esc(s.wordTarget)} words</span>
          <h3>${i + 1}. ${esc(s.heading)}</h3><p class="small muted">${esc(s.purpose)}</p>${list(s.keyPoints)}
          <div class="small muted">Sources: ${esc((s.sourceIds || []).join(", ") || "—")} · Criteria: ${esc((s.criteriaCovered || []).join(", ") || "—")}</div></div>`
      )
      .join("")}`;
}

function renderReview(d) {
  const sevOrder = { high: 0, medium: 1, low: 2 };
  const cc = d.citationCheck || {};
  const ccItems = [
    ["Cited but not in reference list", cc.citedButNotListed],
    ["In reference list but never cited", cc.listedButNotCited],
    ["Format problems", cc.formatProblems],
    ["Claims needing support", cc.unsupportedClaims],
  ].filter(([, v]) => v?.length);
  return `
    <div class="row" style="align-items:flex-end;gap:1.5rem">
      <div><div class="score">${esc(d.overallScore)}<span class="muted" style="font-size:1rem">/100</span></div><div class="muted">Predicted: <b>${esc(d.predictedGrade)}</b></div></div>
      <span class="badge ${d.verdict === "ready" ? "ok" : "warn"}" style="font-size:.9rem">${d.verdict === "ready" ? "Ready to deliver" : "Needs revision"}</span>
    </div>
    <p>${esc(d.summary)}</p>
    <h3>Criteria</h3>
    ${(d.criteriaScores || [])
      .map((c) => `<div style="margin:.5rem 0"><div class="row"><b>${esc(c.criterion)}</b><span class="spacer"></span>${esc(c.score)}</div><div class="bar"><div style="width:${Math.min(100, c.score)}%"></div></div><div class="small muted">${esc(c.comment)}</div></div>`)
      .join("")}
    <h3 style="margin-top:1rem">Checklist</h3>
    <ul class="check">${(d.checklist || []).map((c) => `<li>${c.met ? "✅" : "❌"} ${esc(c.item)} ${c.note ? `<span class="small muted">— ${esc(c.note)}</span>` : ""}</li>`).join("")}</ul>
    <h3>Issues to fix (${(d.issues || []).length})</h3>
    ${(d.issues || [])
      .sort((a, b) => sevOrder[a.severity] - sevOrder[b.severity])
      .map((i) => `<div class="section-card sev-${esc(i.severity)}"><span class="badge ${i.severity === "high" ? "bad" : i.severity === "medium" ? "warn" : ""}">${esc(i.severity)}</span> <b>${esc(i.location)}</b><div>${esc(i.problem)}</div><div class="small"><b>Fix:</b> ${esc(i.fix)}</div></div>`)
      .join("")}
    ${ccItems.length ? `<h3>Citation check</h3>${ccItems.map(([t, v]) => `<b class="small">${t}</b>${list(v)}`).join("")}` : `<p class="small muted">Citation check: no problems found.</p>`}
    <h3>Strengths</h3>${list(d.strengths)}
    <p class="small muted">Approve to send these fixes to the Reviser, or edit the list first.</p>`;
}

// ---------- boot ----------
CONFIG = await api("/api/config");
if (CONFIG.demo) document.getElementById("demoBadge").classList.remove("hidden");
route();
