# Assignment Studio

A web app where a team of AI agents researches and writes assignments with you, one step at a time. You check and approve each step before the next agent starts, so you stay in control of quality.

## The agent team

| # | Agent | What it does |
|---|-------|--------------|
| 1 | **Brief Analyst** | Reads the brief, rubric and attached files (PDF/DOCX). Pulls out the real question, word count, referencing style, marking criteria and a delivery checklist. Flags anything unclear to check with the client. |
| 2 | **Research Agent** | Searches the web and reads sources. Prefers peer-reviewed and official sources. Writes research notes and a numbered source list with real links. |
| 3 | **Outline Architect** | Thesis, sections, word budget per section, key points, and which sources and marking criteria each section covers. |
| 4 | **Section Writers** | Several writers draft sections at the same time. Each one cites only the researched sources. |
| 5 | **Editor** | Joins the sections into one document with smooth flow, fixes the word count, and builds the reference list. |
| 6 | **Quality Reviewer** | Marks it like a strict tutor: a score per criterion, the checklist, a citation check, and a list of fixes. |
| 7 | **Reviser** | Applies the fixes and produces the final version. |

At every step you can:
- **Run** the agent, with optional extra instructions ("focus on UK sources", "more critical tone").
- **Edit** the output by hand.
- **Re-run** it if you don't like the result.
- **Approve** it to unlock the next agent.

If you change an earlier step, later steps are marked **outdated** so you know to re-run them. **⚡ Autopilot** runs and approves all remaining steps for you. When you're done, download the result as **Word (.docx)** or Markdown.

The **Orders** page tracks every order: client, deadline countdown, progress, status (New → In progress → Ready → Delivered) and payment.

## Setup (one time)

1. Install **Node.js 22 or newer** from https://nodejs.org
2. Get a Claude API key from https://console.anthropic.com (Settings → API keys). API use is billed separately from a Claude.ai subscription.
3. In this folder, copy `.env.example` to `.env` and paste your key after `ANTHROPIC_API_KEY=`.
4. Open a terminal in this folder and run:
   ```
   npm install
   npm start
   ```
5. Open http://localhost:3000 in your browser.

**Try it free first:** `npm run demo` starts the app with sample output and no API key, so you can click through the whole workflow.

## Good to know

- **Cost:** each order makes about 10–15 Claude calls plus web searches. The order page shows how many tokens were used, and your exact spend is in the Anthropic Console.
- **Your data** stays on your computer in the `data/` folder (one file per order). Back it up if it matters.
- **Always check before delivery.** Open a few source links, read the final text, and check the reviewer's checklist. The agents are instructed never to invent references, but you are the final quality check.
- **Academic rules:** many universities forbid submitting work written by someone else, and some countries (for example England, Australia and Ireland) have laws against providing or advertising this as a service to students. Make sure the way you use and sell this work is legal where you and your clients are.

## For developers

- `src/agents.js`: the agents' instructions and the order they run in
- `src/llm.js`: Claude API calls (streaming, web search and web fetch, refusal fallback)
- `src/server.js`: Express API, live progress (Server-Sent Events), autopilot, export
- `public/`: the web interface (plain HTML, CSS and JS)
- `npm test`: unit tests
