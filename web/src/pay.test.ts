import { describe, it, expect } from "vitest";
import { readPayLink } from "./screens/Pay";

describe("pay page link", () => {
  it("reads the UPI link, payee, shop and amount", () => {
    const upi = "upi://pay?pa=sharmakirana%40okaxis&pn=Sharma%20Kirana%20Store&am=80.00&tn=MUNIM-4";
    expect(readPayLink(`#/pay?u=${encodeURIComponent(upi)}`)).toEqual({ upi, payee: "sharmakirana@okaxis", name: "Sharma Kirana Store", amount: 80 });
  });
  it("rejects anything that isn't a upi://pay link", () => {
    expect(readPayLink(`#/pay?u=${encodeURIComponent("javascript:alert(1)")}`)).toBeNull();
    expect(readPayLink(`#/pay?u=${encodeURIComponent("https://evil.example")}`)).toBeNull();
    expect(readPayLink("#/pay")).toBeNull();
  });
});
