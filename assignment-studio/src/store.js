// Simple JSON-file storage: one file per project in data/projects.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const DATA_DIR = process.env.DATA_DIR || path.resolve("data");
const PROJECTS_DIR = path.join(DATA_DIR, "projects");
export const UPLOADS_DIR = path.join(DATA_DIR, "uploads");
fs.mkdirSync(PROJECTS_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const file = (id) => {
  if (!/^[a-z0-9-]+$/i.test(id)) throw new Error("Bad project id");
  return path.join(PROJECTS_DIR, `${id}.json`);
};

export function newId() {
  return crypto.randomBytes(6).toString("hex");
}

export function listProjects() {
  return fs
    .readdirSync(PROJECTS_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(fs.readFileSync(path.join(PROJECTS_DIR, f), "utf8")));
}

export function getProject(id) {
  const f = file(id);
  if (!fs.existsSync(f)) return null;
  return JSON.parse(fs.readFileSync(f, "utf8"));
}

export function saveProject(p) {
  p.updatedAt = new Date().toISOString();
  const f = file(p.id);
  fs.writeFileSync(f + ".tmp", JSON.stringify(p, null, 2));
  fs.renameSync(f + ".tmp", f);
  return p;
}

export function deleteProject(id) {
  const f = file(id);
  if (fs.existsSync(f)) fs.unlinkSync(f);
  fs.rmSync(path.join(UPLOADS_DIR, id), { recursive: true, force: true });
}
