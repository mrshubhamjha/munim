import { describe, it, expect } from "vitest";
import { parseAmount, parsePhone, findNumbers, pickAmount } from "./numbers";
import { tokenize } from "./normalize";

const cases: Array<[string, number | null]> = [
  // digits
  ["120", 120],
  ["₹120", 120],
  ["Rs 1,200", 1200],
  ["120rs", 120],
  ["1200.50", 1200.5],
  ["१२०", 120],
  ["१,२००", 1200],
  ["रमेश ने १२० दिए", 120],
  // Hindi words, Roman
  ["ek", 1],
  ["paanch", 5],
  ["gyarah", 11],
  ["ikkis", 21],
  ["baees", 22],
  ["unattees", 29],
  ["untees", 29],
  ["chhattis", 36],
  ["unchaas", 49],
  ["pachpan", 55],
  ["sattar", 70],
  ["assi", 80],
  ["ninyanve", 99],
  // Hindi words, Devanagari
  ["बीस", 20],
  ["सत्तर", 70],
  ["उनतीस", 29],
  ["पचास", 50],
  ["एक सौ बीस", 120],
  ["डेढ़ सौ", 150],
  ["ढाई सौ", 250],
  ["साढ़े तीन सौ", 350],
  ["दो हज़ार", 2000],
  // multipliers
  ["ek sau bees", 120],
  ["do sau", 200],
  ["paanch sau pachaas", 550],
  ["teen hazaar", 3000],
  ["do hazaar teen sau", 2300],
  ["ek lakh", 100000],
  ["ek lakh bees hazaar", 120000],
  ["sau", 100],
  ["hazaar", 1000],
  // fractions
  ["dedh sau", 150],
  ["dhai sau", 250],
  ["saade teen sau", 350],
  ["paune do hazaar", 1750],
  ["sava sau", 125],
  ["sava do sau", 225],
  ["dedh hazaar", 1500],
  ["dhai hazaar", 2500],
  ["paune sau", 75],
  // Marathi
  ["don", 2],
  ["paach", 5],
  ["saha", 6],
  ["daha", 10],
  ["vees", 20],
  ["pannas", 50],
  ["shambhar", 100],
  ["don shambhar", 200],
  ["teen hajar", 3000],
  // English
  ["fifteen", 15],
  ["one twenty", 120],
  ["one hundred twenty", 120],
  ["one hundred and twenty", 120],
  ["twenty five", 25],
  ["two thousand five hundred", 2500],
  ["five hundred", 500],
  // corrections and noise
  ["120 nahi 210", 210],
  ["Ramesh ne 120... nahi, 210 udhaar", 210],
  ["nahi, 120 nahi, 210", 210],
  ["likh do", null],
  ["hata do", null],
  ["kuch nahi", null],
  ["", null],
];

describe("parseAmount", () => {
  it.each(cases)("%s → %s", (input, expected) => {
    expect(parseAmount(input)).toBe(expected);
  });

  it("has at least 40 cases", () => {
    expect(cases.length).toBeGreaterThanOrEqual(40);
  });
});

describe("confusable numbers", () => {
  const alts = (s: string) => pickAmount(tokenize(s)).alternatives;
  it("sattar offers 17", () => expect(alts("sattar rupaye")).toEqual([70, 17]));
  it("satrah offers 70", () => expect(alts("satrah")).toEqual([17, 70]));
  it("pandrah offers 50", () => expect(alts("pandrah")).toEqual([15, 50]));
  it("pachaas offers 15", () => expect(alts("pachaas")).toEqual([50, 15]));
  it("fifteen offers fifty", () => expect(alts("fifteen")).toEqual([15, 50]));
  it("unnees offers 29", () => expect(alts("unnees")).toEqual([19, 29]));
  it("ek sau sattar offers 117", () => expect(alts("ek sau sattar")).toEqual([170, 117]));
  it("digits are never ambiguous", () => expect(alts("70")).toEqual([]));
  it("two numbers without nahi are flagged", () => {
    const r = pickAmount(tokenize("2 kilo cheeni 120"));
    expect(r.multiple).toBe(true);
    expect(r.amount).toBe(120);
  });
  it("finds separate numbers side by side", () => {
    expect(findNumbers(tokenize("120 210")).map((p) => p.value)).toEqual([120, 210]);
  });
});

describe("parsePhone", () => {
  it("reads digits", () => expect(parsePhone("98765 43210")).toBe("9876543210"));
  it("reads +91", () => expect(parsePhone("+91 98765 43210")).toBe("9876543210"));
  it("reads spoken digits", () => expect(parsePhone("nau aath saat chhah paanch chaar teen do ek shunya")).toBe("9876543210"));
  it("rejects short numbers", () => expect(parsePhone("12345")).toBeNull());
  it("returns null for skip", () => expect(parsePhone("skip")).toBeNull());
});

describe("half before sau / hazaar", () => {
  it("adha sau = 50, aadhe hazaar = 500, but adha kilo is not an amount", () => {
    expect(parseAmount("adha sau")).toBe(50);
    expect(parseAmount("Rakesh ka aadha sau baaki")).toBe(50);
    expect(parseAmount("aadhe hazaar")).toBe(500);
    expect(parseAmount("adha kilo")).toBeNull();
    expect(parseAmount("dedh sau")).toBe(150);
  });
});
