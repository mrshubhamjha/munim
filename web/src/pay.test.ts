import { describe, it, expect } from "vitest";
import { readPayLink } from "./screens/Pay";

describe("pay page link", () => {
  it("reads the UPI link, payee, shop and amount", () => {
    const upi = "upi://pay?pa=sharmakirana%40okaxis&pn=Sharma%20Kirana%20Store&am=80.00&tn=MUNIM-4";
    expect(readPayLink(`#/pay?u=${encodeURIComponent(upi)}`)).toEqual({ upi, payee: "sharmakirana@okaxis", name: "Sharma Kirana Store", amount: 80 });
  });
  it("reads the short form used in WhatsApp messages", () => {
    const r = readPayLink("#/pay?pa=sharmakirana@okaxis&am=80.00&pn=Sharma+Kirana+Store&tn=MUNIM-4");
    expect(r).toEqual({ upi: "upi://pay?pa=sharmakirana%40okaxis&pn=Sharma%20Kirana%20Store&am=80.00&tn=MUNIM-4", payee: "sharmakirana@okaxis", name: "Sharma Kirana Store", amount: 80 });
    expect(readPayLink("#/pay?pa=bad payee&am=80")).toBeNull();
    expect(readPayLink("#/pay?pa=a@b&am=80;drop")).toBeNull();
  });
  it("rejects anything that isn't a upi://pay link", () => {
    expect(readPayLink(`#/pay?u=${encodeURIComponent("javascript:alert(1)")}`)).toBeNull();
    expect(readPayLink(`#/pay?u=${encodeURIComponent("https://evil.example")}`)).toBeNull();
    expect(readPayLink("#/pay")).toBeNull();
  });
});
