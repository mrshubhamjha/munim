import { describe, it, expect } from "vitest";
import { matchCustomer, nameScore, jaroWinkler } from "./names";

const customers = [
  { id: 1, name: "Ramesh", tag: "chashme wala", aliases: ["R KUMAR"] },
  { id: 2, name: "Rakesh", tag: "building 4", aliases: [] },
  { id: 3, name: "Sunita didi", tag: null, aliases: [] },
  { id: 4, name: "Pinky", tag: null, aliases: [] },
  { id: 5, name: "Imran bhai", tag: null, aliases: [] },
];

describe("names", () => {
  it("jaro-winkler basics", () => {
    expect(jaroWinkler("martha", "marhta")).toBeCloseTo(0.961, 2);
    expect(jaroWinkler("abc", "abc")).toBe(1);
  });
  it("exact name matches even with a similar one around", () => {
    const d = matchCustomer("Ramesh", customers);
    expect(d.kind).toBe("match");
    if (d.kind === "match") expect(d.match.customer.id).toBe(1);
  });
  it("Rakes asks Ramesh or Rakesh", () => {
    const d = matchCustomer("Rakes", customers);
    expect(d.kind).toBe("ask");
    if (d.kind === "ask") expect(d.options.map((o) => o.customer.name).sort()).toEqual(["Rakesh", "Ramesh"]);
  });
  it("Naresh is a new customer", () => {
    expect(matchCustomer("Naresh", customers).kind).toBe("new");
  });
  it("titles are ignored for matching", () => {
    expect(nameScore("Sunita", "Sunita didi")).toBe(1);
    expect(nameScore("Imran", "Imran bhai")).toBe(1);
  });
  it("Devanagari names match", () => {
    const d = matchCustomer("राकेश", customers);
    expect(d.kind).toBe("match");
    if (d.kind === "match") expect(d.match.customer.id).toBe(2);
  });
  it("aliases match", () => {
    const d = matchCustomer("R Kumar", customers);
    expect(d.kind).toBe("match");
    if (d.kind === "match") expect(d.match.customer.id).toBe(1);
  });
  it("spelling variant Pinki matches Pinky", () => {
    const d = matchCustomer("Pinki", customers);
    expect(d.kind).toBe("match");
  });
});
