import { describe, it, expect } from "vitest";
import { stripWakeWord, isStopPhrase } from "./handsfree";

describe("wake word", () => {
  it.each([
    ["Munim, Ramesh ne 120 udhaar liya", "Ramesh ne 120 udhaar liya"],
    ["munim ji Ramesh ka kitna baaki hai", "Ramesh ka kitna baaki hai"],
    ["Muneem total kitna udhaar hai?", "total kitna udhaar hai?"],
    ["मुनीम रमेश ने 120 उधार लिया", "रमेश ने 120 उधार लिया"],
    ["hey munim, Pinky ko reminder bhejo", "Pinky ko reminder bhejo"],
    ["Munim", ""],
  ])("%s", (input, cmd) => expect(stripWakeWord(input)).toBe(cmd));

  it.each(["Ramesh ne 120 udhaar liya", "bhaiya ek kilo cheeni dena", "municipal office band hai"])("ignores %s", (t) => {
    expect(stripWakeWord(t)).toBeNull();
  });

  it.each(["band karo", "bas", "Stop.", "ruk jao", "बंद करो"])("stop phrase %s", (t) => expect(isStopPhrase(t)).toBe(true));
  it("a command is not a stop phrase", () => expect(isStopPhrase("Ramesh ka kitna baaki hai")).toBe(false));
});
