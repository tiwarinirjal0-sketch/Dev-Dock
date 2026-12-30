import path from "node:path";

export const PROJECTS_DIR = path.resolve(
  process.env.PROJECTS_DIR || path.join(process.cwd(), "deployed-projects"),
);

export const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || "uploads");
