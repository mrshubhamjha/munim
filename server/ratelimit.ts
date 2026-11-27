/** Small in-memory limiter: N requests per minute per IP, plus a daily cap for everyone. */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  private day = "";
  private dayCount = 0;

  constructor(private perMinute: number, private perDay: number, private now: () => number = Date.now) {}

  allow(ip: string): boolean {
    const t = this.now();
    const today = new Date(t).toISOString().slice(0, 10);
    if (today !== this.day) { this.day = today; this.dayCount = 0; this.hits.clear(); }
    if (this.dayCount >= this.perDay) return false;
    const recent = (this.hits.get(ip) ?? []).filter((x) => t - x < 60_000);
    if (recent.length >= this.perMinute) { this.hits.set(ip, recent); return false; }
    recent.push(t);
    this.hits.set(ip, recent);
    this.dayCount++;
    return true;
  }
}
