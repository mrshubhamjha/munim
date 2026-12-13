import { describe, it, expect } from "vitest";
import { createGeminiPhotoReader, ImportError } from "./index";

const page = { kind: "balances", readable: true, page_total: 500, rows: [
  { name: "Ramesh", phone: null, type: "credit", amount: 340, date: null, note: null, unsure: false },
  { name: "Sunita", phone: "9811177701", type: "credit", amount: 160, date: null, note: "doodh", unsure: true },
] };

function fakeFetch(status: number, body: unknown, seen: { url?: string; init?: RequestInit } = {}) {
  return (async (url: string, init: RequestInit) => {
    seen.url = url; seen.init = init;
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
}
const ok = (obj: unknown) => ({ status: "completed", steps: [{ type: "thought", signature: "x" }, { type: "model_output", content: [{ type: "text", text: JSON.stringify(obj) }] }] });

describe("Gemini khata photo reader", () => {
  it("sends the image with a JSON schema and returns import rows", async () => {
    const seen: { url?: string; init?: RequestInit } = {};
    const read = createGeminiPhotoReader("GK", "gemini-3.5-flash", fakeFetch(200, ok(page), seen));
    const r = await read("QUJD", "image/jpeg");
    expect(seen.url).toMatch(/\/v1beta\/interactions$/);
    expect((seen.init!.headers as Record<string, string>)["x-goog-api-key"]).toBe("GK");
    const body = JSON.parse(String(seen.init!.body));
    expect(body.model).toBe("gemini-3.5-flash");
    expect(body.store).toBe(false);
    expect(body.input[1]).toEqual({ type: "image", data: "QUJD", mime_type: "image/jpeg" });
    expect(body.response_format.mime_type).toBe("application/json");
    expect(r.format).toBe("photo");
    expect(r.rows.map((x) => [x.name, x.phone, x.amount])).toEqual([["Ramesh", null, 340], ["Sunita", "9811177701", 160]]);
    expect(r.expected).toEqual({ credit: 500, payment: 0 });
  });

  it("reads only the model output step", async () => {
    const body = { status: "completed", steps: [{ type: "thought", content: [{ type: "text", text: "thinking…" }] }, { type: "model_output", content: [{ type: "text", text: JSON.stringify(page) }] }] };
    const r = await createGeminiPhotoReader("GK", "m", fakeFetch(200, body))("QUJD", "image/png");
    expect(r.rows).toHaveLength(2);
  });

  it("explains a bad key, rate limits, blocked and unreadable answers", async () => {
    const run = (status: number, body: unknown) => createGeminiPhotoReader("GK", "m", fakeFetch(status, body), 1000, 1)("QUJD", "image/jpeg");
    await expect(run(400, { error: { message: "API key not valid. Please pass a valid API key.", status: "INVALID_ARGUMENT" } })).rejects.toThrow(/GEMINI_API_KEY galat/);
    await expect(run(403, { error: { status: "PERMISSION_DENIED" } })).rejects.toThrow(/GEMINI_API_KEY galat/);
    await expect(run(429, {})).rejects.toThrow(/busy hain.*dobara koshish/);
    await expect(run(500, {})).rejects.toThrow(/busy hain/);
    await expect(run(200, { status: "failed", steps: [] })).rejects.toThrow(/padhi nahi ja sakti/);
    await expect(run(200, ok({ nope: 1 }))).rejects.toThrow(/saaf list nahi/);
    await expect(run(200, ok({ ...page, readable: false }))).rejects.toThrow(ImportError);
  });

  it("network failure is a friendly error", async () => {
    const boom = (async () => { throw new Error("ECONNRESET"); }) as unknown as typeof fetch;
    await expect(createGeminiPhotoReader("GK", "m", boom, 1000, 1)("QUJD", "image/jpeg")).rejects.toThrow(/dobara koshish/i);
  });

  it("a busy model (503) hands the page to the next model", async () => {
    const used: string[] = [];
    const f = (async (_u: string, init: RequestInit) => {
      const m = JSON.parse(String(init.body)).model; used.push(m);
      return m === "big" ? new Response('{"error":{"message":"high demand"}}', { status: 503 }) : new Response(JSON.stringify(ok(page)));
    }) as unknown as typeof fetch;
    const r = await createGeminiPhotoReader("GK", ["big", "lite"], f, 1000, 1)("QUJD", "image/jpeg");
    expect(used).toEqual(["big", "lite"]);
    expect(r.rows.length).toBeGreaterThan(0);
  });
});
