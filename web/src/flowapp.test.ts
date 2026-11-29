import { describe, it, expect } from "vitest";
import { isBulkInsert } from "./flowapp";

describe("Wispr Flow app dictation", () => {
  it("a whole sentence at once is a dictation", () => {
    expect(isBulkInsert("", "Ramesh ne 120 udhaar liya")).toBe(true);
    expect(isBulkInsert("Ramesh ", "Ramesh ne 120 udhaar liya")).toBe(true);
  });
  it("keystrokes and single words are not", () => {
    expect(isBulkInsert("Ramesh n", "Ramesh ne")).toBe(false);
    expect(isBulkInsert("", "Ramesh")).toBe(false);
    expect(isBulkInsert("", "Sunitadidi")).toBe(false);
  });
  it("replacing the text with a shorter one is not", () => {
    expect(isBulkInsert("Ramesh ne 120 udhaar liya", "Rakesh")).toBe(false);
  });
});
