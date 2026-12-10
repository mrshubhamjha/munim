export interface Shop {
  id: number; name: string; upi_id: string | null;
  reply_language: "hi" | "mr" | "en"; stt_engine: "wispr" | "browser";
}
export interface Customer {
  id: number; name: string; tag: string | null; phone: string | null; language: string;
  balance_paise: number; entry_count: number; avg_entry_paise: number; oldest_due_at: string | null; aliases: string[];
}
export interface Entry {
  id: number; customer_id: number; customer_name: string; type: "credit" | "payment";
  amount_paise: number; note: string | null; source: string; utr: string | null;
  deleted_at: string | null; created_at: string; transcript: string | null; engine: string | null;
}
export interface AppState {
  shop: Shop;
  totals: { total_paise: number; customers_with_due: number; customer_count: number };
  keys: { wispr: boolean; llm: boolean; tts: boolean; photo?: boolean };
  /** Who reads khata photos on Import: "Gemini" or "Claude" (null without a key). */
  photo_engine?: string | null;
  /** Who understands what's said: an AI first (rules as fallback), or rules first. */
  ai?: { engine: string; first: boolean } | null;
  /** Bills get Razorpay payment links (test_mode: no real money). */
  razorpay?: { test_mode: boolean } | null;
  /** This shop has the 3-month sample history (for Insights). */
  sample_data?: boolean;
  /** Munim runs on this Mac with the Wispr Flow bridge: hands-free "Wispr … done". */
  wispr_bridge?: boolean;
  /** True on the public link: this visitor has a private copy of the demo shop. */
  private_demo?: boolean;
  /** The logged-in shop owner, or null on the demo. */
  account?: { phone: string } | null;
  /** Login is available; "test" shows the OTP on screen instead of sending an SMS. */
  login?: { otp_mode: "test" | "sms" } | null;
}

const DATA_CACHE = "munim-api";
const NO_CACHE = /^\/api\/(auth|pay|webhooks|wispr|tts|health|command|payments\/online)/;

/** Keep a copy of what was loaded, so the app can show it without internet. */
function remember(url: string, data: unknown) {
  if (typeof caches === "undefined" || NO_CACHE.test(url)) return;
  void caches.open(DATA_CACHE).then((c) => c.put(url, new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json" } }))).catch(() => undefined);
}
async function recalled<T>(url: string): Promise<T | undefined> {
  if (typeof caches === "undefined" || NO_CACHE.test(url)) return undefined;
  const hit = await caches.open(DATA_CACHE).then((c) => c.match(url)).catch(() => undefined);
  return hit ? ((await hit.json()) as T) : undefined;
}

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    // No internet: show the last copy we have.
    if (method === "GET") { const old = await recalled<T>(url); if (old !== undefined) return old; }
    throw e;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error((data as { error?: string }).error || res.statusText), { status: res.status, data });
  if (method === "GET" && !res.headers.get("x-munim-offline")) remember(url, data);
  return data as T;
}

export const api = {
  get: <T>(url: string) => req<T>("GET", url),
  post: <T>(url: string, body?: unknown) => req<T>("POST", url, body ?? {}),
  put: <T>(url: string, body?: unknown) => req<T>("PUT", url, body ?? {}),
  patch: <T>(url: string, body?: unknown) => req<T>("PATCH", url, body ?? {}),
};
