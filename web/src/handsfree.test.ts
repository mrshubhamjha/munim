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

import { stripWispr, endsWithDone, stripDone } from "./handsfree";
describe("Wispr bridge phrases", () => {
  it("hears 'Wispr' the ways recognisers write it", () => {
    for (const t of ["Wispr", "whisper", "Whisper.", "hey wispr", "विस्पर"]) expect(stripWispr(t)).toBe("");
    expect(stripWispr("Wispr Ramesh ne 120 diye")).toBe("Ramesh ne 120 diye");
    expect(stripWispr("Ramesh ne whisper bola")).toBeNull();
  });
  it("'done' / 'ho gaya' / 'bas' at the end stops Wispr, and is removed from the text", () => {
    for (const t of ["done", "Ramesh ne 120 ka saaman liya done", "ho gaya", "Pinky ne 30 diye, bas.", "हो गया"]) expect(endsWithDone(t)).toBe(true);
    expect(endsWithDone("Ramesh ne 120 ka saaman liya")).toBe(false);
    expect(endsWithDone("Donald ne 50 diye")).toBe(false);
    expect(stripDone("Ramesh ne 120 ka saaman liya, done.")).toBe("Ramesh ne 120 ka saaman liya");
    expect(stripDone("Ramesh ne 120 ka saaman liya")).toBe("Ramesh ne 120 ka saaman liya");
  });
});

describe("turning hands-free off by voice", () => {
  it.each(["Hands free off", "Hands-free off.", "handsfree band karo", "hands free band kar do", "Wispr band karo", "Okay, hands free off.", "Munim band karo", "bas", "हैंड्स फ्री बंद करो"])("%s", (t) => {
    expect(isStopPhrase(t)).toBe(true);
  });
  it.each(["Ramesh ne 120 ka saaman liya", "Sunita ka hisaab band karo nahi", "Pinky ne free mein liya"])("not: %s", (t) => {
    expect(isStopPhrase(t)).toBe(false);
  });
});
