import fs from "node:fs";
import path from "node:path";

/**
 * Load KEY=value lines from .env for local `npm start` (Docker Compose passes
 * them itself). Never overrides variables that are already set; empty values
 * are skipped. A missing file is fine.
 */
export function loadDotEnv(file = path.resolve(process.cwd(), ".env")): void {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return;
  }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let value = m[2];
    if (/^["']/.test(value)) value = value.slice(1, value.lastIndexOf(value[0]) > 0 ? value.lastIndexOf(value[0]) : undefined);
    else value = value.replace(/\s+#.*$/, "").trim();
    if (value && process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}
