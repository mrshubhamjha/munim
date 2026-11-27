import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadDotEnv } from "./env";

const keys = ["T_A", "T_B", "T_C", "T_D", "T_E"];
afterEach(() => keys.forEach((k) => delete process.env[k]));

describe("loadDotEnv", () => {
  it("loads values, skips empty ones and comments, never overrides", () => {
    const f = path.join(os.tmpdir(), `munim-env-${Date.now()}`);
    fs.writeFileSync(f, ["# comment", "T_A=abc", "T_B=", "T_C=\"quoted value\"", "T_D=x  # note", "T_E=new"].join("\n"));
    process.env.T_E = "old";
    loadDotEnv(f);
    expect(process.env.T_A).toBe("abc");
    expect(process.env.T_B).toBeUndefined();
    expect(process.env.T_C).toBe("quoted value");
    expect(process.env.T_D).toBe("x");
    expect(process.env.T_E).toBe("old");
  });
  it("ignores a missing file", () => expect(() => loadDotEnv("/nonexistent/.env")).not.toThrow());
});
