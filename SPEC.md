# Munim: Claude Code Build Spec

Nov 27, 2026 · @Shubham

## Context and how to use this spec

Munim is a voice-first khata (credit ledger) for Indian kirana owners and tradespeople. It is the Round 2 build for the Scaler × Wispr Flow "India Runs on Voice" hackathon, theme: Livelihoods and small business. One submission only, due 30 Nov 2026, 11:59 pm IST.

**How to use it:** export this doc as Markdown, save it as `SPEC.md` in an empty repo, then tell Claude Code: "Read SPEC.md fully. Build Munim exactly as specified, following the build order in the last section. Ask me before changing any hard rule."

**Goal:** one core flow that works end to end, not a full product:

1. The shopkeeper speaks a credit entry ("Ramesh ne 120 ka saaman liya, udhaar").
2. Munim shows and speaks a confirmation, with undo.
3. The khata updates.
4. A pasted UPI payment SMS is matched to the customer and clears the due.
5. The shopkeeper asks "Ramesh ka kitna baaki hai?" and hears the answer.
6. "Ramesh ko reminder bhejo" opens WhatsApp with a message and a UPI pay link.

**Out of scope:** itemised bills, expenses, stock, Khatabook import, multi-shop, login, reading real phone SMS, payment gateways. Do not build these unless asked.

## Hard rules (do not break)

These come from the hackathon's Round 2 rules. Breaking any of them can fail the submission.

1. **Runs with one command:** `docker compose up` from a fresh clone must build and start the app.
2. **No secret keys needed to start:** the app must start and show its main screen with no `.env` file and no real keys. Any feature that needs a key shows "key not set" and the app keeps working through a fallback.
3. **Never commit real keys:** `.env` is in `.gitignore`. Ship a `.env.example` listing every variable with placeholder values.
4. **Voice-first:** the end user gives input by voice. Typing is only a fallback for corrections.
5. **Public repo:** the code goes on a public GitHub repo. Nothing private, no private submodules.
6. **Demo data:** seed a demo shop with 5 customers and existing balances on first start, so the main screen is never empty.
7. **Same app everywhere:** the optional live link must run the same code as the repo, be a public URL, and have no login.
8. **Stay small:** one core flow done well beats many half-features. Do not add out-of-scope features.

## Tech stack and architecture

One container serves both the frontend and a small backend. A backend is needed because it hides the Wispr and LLM keys from the browser and stores the khata.

| Part | Choice |
|---|---|
| Language | TypeScript everywhere |
| Frontend | React + Vite, mobile-first, plain CSS or Tailwind |
| Backend | Node 20 + Express, serves the built frontend and `/api/*` |
| Database | SQLite via `better-sqlite3`, file at `/app/data/munim.db` (Docker volume) |
| Speech-to-text | Wispr Flow Voice API if `WISPR_API_KEY` is set, else the browser Web Speech API |
| Intent parsing | Rule-based parser (always on) + optional LLM if `LLM_API_KEY` is set |
| Voice replies | Browser `speechSynthesis` with a Hindi (`hi-IN`) voice, English fallback |
| UPI QR | `upi://pay?...` string rendered with the `qrcode` npm package |
| Reminders | `https://wa.me/<phone>?text=<encoded message>` links |

```
Browser (phone or laptop)
  Mic ── audio ──► Backend /api/stt ──► Wispr Flow API  (if WISPR_API_KEY set)
   │                                    context: customer names
   └── else: browser Web Speech API (hi-IN / mr-IN / en-IN)
              │ transcript
              ▼
  Backend /api/parse ── rule parser ──(+ LLM if key set)──► intent JSON
              │
              ▼
  Confirm card + spoken reply ── user confirms / undo / picks option
              │
              ▼
  Backend /api/entries, /api/payments, /api/reminders ──► SQLite
```

**Mic note:** browsers allow microphone access only on `localhost` or HTTPS. Both local Docker and a hosted HTTPS URL work.

## Speech engine: Wispr Flow with browser fallback

Wispr Flow is the primary speech-to-text engine; the browser Web Speech API is the fallback when no key is set. Show both clearly, because using Wispr Flow matters for this hackathon.

**Before writing STT code:** read the official Wispr Flow API docs at https://api-docs.wisprflow.ai/llms.txt and follow them exactly for the endpoint URL, auth header, audio format, language and context fields. Do not guess field names.

**Wispr path (when `WISPR_API_KEY` is set):**

1. Hold-to-talk: the frontend records audio with `MediaRecorder` while the mic button is held.
2. On release, it uploads the clip to `POST /api/stt`.
3. The backend converts the audio to the format the Wispr docs require, then calls the Wispr REST transcribe endpoint with the key from the environment. The key never reaches the browser.
4. Send the shop's customer names (and tags) in Wispr's context fields, so names like Ramesh and Rakesh come back right.
5. Return `{ text, engine: "wispr", ms }` to the frontend. Log the latency.

Use the REST endpoint first; it fits hold-to-talk. The WebSocket streaming endpoint is a later improvement, only if time allows.

**Fallback path (no key, or Wispr call fails):**

- `POST /api/stt` returns `501 { error: "key not set" }` when there is no key.
- The frontend then uses the browser Web Speech API with the language from settings: `hi-IN` (default), `mr-IN` or `en-IN`.
- If the browser has no speech recognition (e.g. Firefox), show a text box so the flow still works.

**Visible engine badge:** the home screen shows "Speech: Wispr Flow" or "Speech: Browser (Wispr key not set)". Settings has a toggle "Speech engine: Wispr Flow / Browser" so the demo can compare both on the same sentence.

## Core voice flow and intents

Every spoken command becomes one intent JSON, then one visible card plus one short spoken reply.

```json
{ "intent": "add_credit | record_payment | ask_balance | ask_total | send_reminder | correction | undo | confirm_yes | confirm_no | unknown",
  "customer_name": "Ramesh", "customer_tag": "chashme wala",
  "amount": 120, "amount_alternatives": [120],
  "note": "saaman", "confidence": 0.92 }
```

| Intent | Example (any mix of Hindi, Marathi, English) | Action | Spoken reply (Hindi default) |
|---|---|---|---|
| add_credit | "Ramesh ne 120 ka saaman liya, udhaar" | Add credit entry | "Ramesh ke 120 rupaye udhaar likh diye. Ab kul 340 baaki." |
| record_payment | "Ramesh ne 100 de diye" | Add payment entry | "Ramesh ke 100 jama. 240 baaki." |
| ask_balance | "Ramesh ka kitna baaki hai?" | Show customer balance | "Ramesh ke 240 rupaye baaki hain." |
| ask_total | "Total kitna udhaar hai?" | Show shop total | "Kul 4,560 rupaye udhaar baaki hai, 5 logon par." |
| send_reminder | "Ramesh ko reminder bhejo" | Open WhatsApp link | "Ramesh ko reminder bhej rahe hain." |
| correction | "Nahi, 120 nahi, 210" | Edit the last entry | "Theek hai, 210 kar diya." |
| undo | "Galat hai" / "Cancel" | Delete the last entry | "Pichli entry hata di." |

**Saving rule:** if customer and amount are clear and confidence is at least 0.8, save immediately, speak the confirmation and show an Undo button for 10 seconds. Otherwise ask first (see error handling) and save only after "haan" or a tap.

**New customer:** if the name matches no customer, ask "Ramesh naya customer hai? Number boliye ya skip boliye." Save the spoken phone number if given, plus any tag. Phone is optional.

**Reminder:** the message is in the customer's language and includes the amount and a UPI link: `upi://pay?pa=<shop UPI ID>&pn=<shop name>&am=<amount>&tn=MUNIM-<customer id>`. Open `https://wa.me/91<phone>?text=<encoded message>`. If the customer has no phone, say "Ramesh ka number nahi hai" and offer to add one. The customer detail screen also shows the same link as a QR code.

**UPI payment matching (typed or pasted, not voice):** a "Paste payment SMS" box and a "Simulate UPI payment" button with sample SMS texts. Parse amount, payer name and UTR (12-digit reference). Match by saved alias first, then fuzzy name match, then open dues. One match: speak "Ramesh ka 120 aaya, udhaar clear karein?" with Haan / Nahi. Several matches: show buttons. On confirm, record the payment, save the payer name as an alias for that customer, and show any remaining balance. Ignore a UTR that is already recorded.

## Parser rules: numbers, names, intents

The rule-based parser must handle the core flow with no keys at all. The LLM only helps when the rules are unsure.

**Text input:** accept Roman ("Ramesh ne ek sau bees") and Devanagari ("रमेश ने १२०"), mixed in one sentence. Normalise to lowercase Roman with a transliteration step before matching. Strip "rupaye", "rs", "₹", "ka", "ki".

**Numbers:** write `parseAmount()` with a full lookup table and unit tests.

- Digits: Western (120) and Devanagari (१२०).
- Hindi words 1 to 99, in Roman and Devanagari. These are irregular (ikkis, baees, unattees), so use a complete table, not rules.
- Marathi words 1 to 99 (ek, don, teen, chaar, paach, saha... daha, vees).
- English words ("one twenty", "one hundred twenty", "fifteen").
- Multipliers: sau / shambhar = 100, hazaar / hajar = 1,000, lakh = 1,00,000.
- Fractions: sava = +1/4, saade = +1/2, paune = −1/4, dedh = 1.5, dhai = 2.5. So "dedh sau" = 150, "dhai sau" = 250, "saade teen sau" = 350, "paune do hazaar" = 1,750.
- With several numbers in one sentence, the amount is the last one after a "nahi" (correction) or the only one otherwise.

**Intent keywords (examples, extend as needed):**

| Intent | Hindi / Hinglish | Marathi | English |
|---|---|---|---|
| add_credit | udhaar, liya, le gaya, likh do, khate mein | udhaar, ghetla, nela | credit, took, on account |
| record_payment | diye, de diye, jama, chukaya, bhara | dile, bharle, jama | paid, gave, received |
| ask_balance / ask_total | kitna baaki, total kitna | kiti baaki, ekun kiti | how much, balance, total |
| send_reminder | reminder bhejo, yaad dilao | reminder pathva, aathvan kara | send reminder |
| undo | galat, cancel, hata do | chuk, rad kara | wrong, cancel, undo |
| confirm_yes / confirm_no | haan, theek / nahi | ho, barobar / nako, nahi | yes, ok / no |

**Names:** the customer name is usually the word before "ne", "ka", "ki", "ko", "la", "ni", "che". Match against customers and their aliases with a fuzzy score (Jaro-Winkler on transliterated Roman, plus a phonetic key). A score of 0.9 or higher is a match; 0.75 to 0.9 means ask; below 0.75 means a new customer. Titles like "ji", "bhai", "didi", "aunty", "seth" are kept in the display name but ignored for matching.

**Optional LLM:** only if `LLM_API_KEY` is set and the rules return `unknown` or confidence below 0.8. Send the transcript plus the customer list, ask for the same JSON schema only, validate it with `zod`, and fall back to the rule result if validation fails. Use the Anthropic Messages API with the model from `LLM_MODEL` (default `claude-haiku-5-5`), so the model can be changed without code edits.

**Tests:** at least 40 unit tests for `parseAmount()` and 20 for whole sentences, covering every example in this spec.

## Error handling: noise, accents, misheard input

Never save an entry unless both the customer and the amount are clear. Never guess silently.

| Situation | Detection | What Munim does |
|---|---|---|
| Noise or nothing heard | Empty transcript, or fewer than 2 words | Speak "Awaaz saaf nahi aayi, dobara boliye." Nothing saved |
| Low input volume | Live level meter stays low while the button is held | Show "Phone paas laake boliye" under the mic |
| Easily confused numbers | Pairs like satrah/sattar (17/70), pandrah/pachaas (15/50), fifteen/fifty, unnees/untees (19/29) appear, or STT gives alternatives | Ask "17 ya 70?" with two big buttons. Saying "sattar" or tapping picks it |
| Unusual amount | Amount is over 5x that customer's average entry, or over ₹10,000 | Ask "Pakka 5,000?" with Haan / Nahi |
| Similar names | Two customers score 0.75–0.9 (Ramesh / Rakesh) | Ask "Ramesh ya Rakesh?" with buttons showing each tag and balance |
| Mixed languages | Hindi, Marathi and English in one sentence | Handled by the parser; reply in the language chosen in settings |
| Accent / low STT confidence | Engine reports low confidence, or the parser returns unknown | Show the transcript in an editable box: "Yeh suna: ... Sahi hai?" Tap to fix, then save |
| Intent not understood | Parser and LLM both return unknown | Speak "Samjha nahi. Aise boliye: Ramesh ne 120 udhaar liya." |
| Wrong entry saved | User says "galat hai" or taps Undo within 10 s | Remove the entry and confirm "Pichli entry hata di" |
| Duplicate payment | UTR already recorded | Ignore it and show "Yeh payment pehle se darj hai" |
| Wispr API fails or is slow | Error, or no reply within 8 s | Switch to browser speech for that attempt and show a small notice |

Every saved entry keeps its original transcript, so the shopkeeper can show exactly what was said if a customer disputes it.

## Data model

Six SQLite tables cover the core flow. Store money as integer paise to avoid rounding errors. A customer's balance is computed from entries (credits minus payments), never stored separately.

```sql
CREATE TABLE shops (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, owner_phone TEXT,
  upi_id TEXT, reply_language TEXT DEFAULT 'hi', stt_engine TEXT DEFAULT 'wispr'
);
CREATE TABLE customers (
  id INTEGER PRIMARY KEY, shop_id INTEGER REFERENCES shops(id),
  name TEXT NOT NULL, tag TEXT, phone TEXT, language TEXT DEFAULT 'hi',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE customer_aliases (            -- e.g. 'R KUMAR' from a UPI SMS
  id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customers(id),
  kind TEXT CHECK (kind IN ('upi_payer','nickname','vpa')), value TEXT NOT NULL
);
CREATE TABLE voice_commands (
  id INTEGER PRIMARY KEY, shop_id INTEGER REFERENCES shops(id),
  transcript TEXT, engine TEXT, intent TEXT, confidence REAL, latency_ms INTEGER,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE entries (
  id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customers(id),
  voice_command_id INTEGER REFERENCES voice_commands(id),
  type TEXT CHECK (type IN ('credit','payment')), amount_paise INTEGER NOT NULL,
  note TEXT, source TEXT CHECK (source IN ('voice','upi_sms','manual','seed')),
  utr TEXT UNIQUE, deleted_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE reminders (
  id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customers(id),
  amount_paise INTEGER, message TEXT, wa_link TEXT, upi_link TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
```

**Undo** sets `deleted_at` instead of deleting, so history is kept. **Seed data:** shop "Sharma Kirana Store" (UPI ID `sharmakirana@okaxis`, a placeholder) with five customers and entries from the last 30 days: Ramesh (chashme wala, ₹340), Rakesh (building 4, ₹150), Sunita didi (₹1,200), Pinky (₹80, no phone) and Imran bhai (₹0, fully paid). Include one alias, "R KUMAR" for Ramesh, so the SMS matching demo works.

## Screens and UI

Four screens, designed for a phone held in one hand in a busy shop. Large text, big tap targets, high contrast, works in light and dark mode.

1. **Home**
   - Top: "Kul udhaar baaki: ₹4,560" and the speech engine badge.
   - Middle: today's activity as cards (newest first): customer, amount, type, time, and a small "heard: ..." transcript line.
   - Bottom: one large hold-to-talk mic button with a live level meter and the live or final transcript above it.
   - The latest confirmation card shows Undo for 10 seconds and any question buttons ("17 ya 70?", "Ramesh ya Rakesh?", Haan / Nahi).
2. **Customers:** list with name, tag, balance and age of the oldest due, sorted by balance. Search box. Tap a row to open details.
3. **Customer detail:** balance, entries with transcripts, "Send reminder" button (WhatsApp link), and a UPI QR for the balance.
4. **Payments:** "Paste payment SMS" box, "Simulate UPI payment" button with 3 sample SMS texts (one for Ramesh via alias "R KUMAR", one partial payment for Sunita, one duplicate UTR), and recent matches.

**Settings** (gear icon on Home): shop name, shop UPI ID, reply language (Hindi / Marathi / English), speech engine (Wispr Flow / Browser), and a "Reset demo data" button.

**Example phrases** under the mic on first use: "Ramesh ne 120 udhaar liya", "Ramesh ka kitna baaki hai?", "Ramesh ko reminder bhejo".

UI text is Hindi in Roman script by default, with English labels where clearer. No login screen.

## Repo, Docker and README

The repo must start from a fresh clone with `docker compose up` and no `.env` file.

```
munim/
  SPEC.md                this spec
  README.md
  .env.example
  .gitignore             node_modules, dist, data, .env
  docker-compose.yml
  Dockerfile
  server/                Express API, parser, SQLite, Wispr client
    parser/              parseAmount, intents, names + tests
  web/                   React + Vite frontend
  data/                  SQLite file at runtime (git-ignored)
```

**docker-compose.yml** (uses `${VAR:-}` defaults so it works with or without a `.env` file, on any Compose version):

```yaml
services:
  munim:
    build: .
    ports: ["3000:3000"]
    environment:
      PORT: 3000
      WISPR_API_KEY: ${WISPR_API_KEY:-}
      LLM_API_KEY: ${LLM_API_KEY:-}
      LLM_MODEL: ${LLM_MODEL:-claude-haiku-5-5}
    volumes: ["munim-data:/app/data"]
volumes:
  munim-data:
```

**.env.example**

```
# All optional. Munim runs without any of these.
WISPR_API_KEY=your-wispr-flow-api-key   # Wispr Flow speech-to-text (else browser speech)
LLM_API_KEY=your-anthropic-api-key      # smarter intent parsing (else rules only)
LLM_MODEL=claude-haiku-5-5
```

**Dockerfile:** multi-stage on `node:20-slim`. The build stage installs `python3 make g++` for `better-sqlite3`, builds the frontend, and compiles the server. The runtime stage copies only what it needs and runs `node server/dist/index.js`. Read `PORT` from the environment (hosting platforms set it). Add `GET /api/health`. Prefer converting audio in the browser (Web Audio API) to the format Wispr needs, so the image needs no `ffmpeg`.

**README.md must include:** a one-line pitch; YouTube demo link and live link (placeholders until ready); quick start (`git clone`, `docker compose up`, open `http://localhost:3000`); the env var table and what happens without each key; how Wispr Flow is used (speech engine with customer-name context) and the browser fallback; example phrases to try; how to run tests; known limits (simulated SMS, Chrome recommended for browser speech). Add an MIT `LICENSE`.

## Deployment (optional live link)

Hosting is not required. The live link is only a small bonus, so deploy only after the core flow, video and deck are safe.

**Recommended: Railway**, deploying the same `Dockerfile` from the GitHub repo.

1. New project → Deploy from GitHub repo → Railway detects the `Dockerfile` (it does not use `docker-compose.yml`).
2. The app reads `PORT` from the environment, which Railway sets.
3. Generate a public domain. It is HTTPS, which the microphone needs.
4. Optional: attach a volume at `/app/data` so entries survive redeploys. Without it, the app simply re-seeds demo data, which is fine for judging.
5. Set `WISPR_API_KEY` (and `LLM_API_KEY`) as Railway variables so the live demo uses Wispr Flow. Never put them in the repo.

Check Railway's current plan and limits before deploying. Render or Fly.io work the same way with the Dockerfile; avoid any free tier that sleeps, because a cold start can look broken to an evaluator.

**Protect your keys on a public URL:** anyone can use the live link, so rate-limit `/api/stt` and `/api/parse` (for example, 20 requests per minute per IP and a daily cap) and return the browser-speech fallback when the limit is hit.

**Keep it up:** the link must stay reachable during evaluation (results on 2 Dec), and through Round 3 if shortlisted. Keep the repo public for at least as long.

## Build order and acceptance tests

Build in this order and commit after each step. Each step must leave `docker compose up` working.

1. **Skeleton:** repo layout, Dockerfile, compose, Express serving a React page, `/api/health`, SQLite schema, seed data. Home shows the total and today's cards.
2. **Parser:** `parseAmount()`, intents and name matching, with all unit tests passing. No speech yet; test with a text box.
3. **Browser speech path:** hold-to-talk, live transcript, parse, confirmation card, spoken reply, Undo.
4. **Questions and errors:** "17 ya 70?", "Ramesh ya Rakesh?", unusual amount, new customer, noise retry, editable transcript.
5. **Balance, reminders and QR:** ask_balance, ask_total, WhatsApp link, UPI QR on customer detail.
6. **Payments:** paste or simulate SMS, alias matching, partial payment, duplicate UTR.
7. **Wispr Flow:** `/api/stt` with customer-name context, engine badge, settings toggle, fallback on failure.
8. **Optional LLM** parsing, then **rate limits**, README and polish.

**Working rules for Claude Code:** keep to this spec and ask before adding features; run tests before each commit; never commit secrets; if the Wispr docs differ from this spec, follow the docs and note the difference in the README.

**Acceptance tests (all must pass before submission):**

- [ ] Fresh clone, no `.env`: `docker compose up` starts and Home shows 5 seeded customers.
- [ ] Speech badge reads "Browser (Wispr key not set)" without a key, and "Wispr Flow" with one.
- [ ] "Ramesh ne 120 ka saaman liya, udhaar" adds ₹120 to Ramesh and speaks the new total.
- [ ] "Ramesh ne dedh sau de diye" records a ₹150 payment.
- [ ] "Ramesh ne 120... nahi, 210 udhaar" saves ₹210, not ₹120.
- [ ] A sentence with "sattar" heard as ambiguous shows "17 ya 70?" and saves only after a choice.
- [ ] "Rakes ne 50 liya" asks "Ramesh ya Rakesh?"
- [ ] "Naresh ne 80 liya" asks whether Naresh is a new customer.
- [ ] Empty or noisy input speaks "Awaaz saaf nahi aayi" and saves nothing.
- [ ] "Ramesh ka kitna baaki hai?" and "Total kitna udhaar hai?" are answered aloud.
- [ ] "Ramesh ko reminder bhejo" opens a wa.me link with the amount and a UPI link; Pinky (no phone) gets the no-number message.
- [ ] Pasted SMS from "R KUMAR" for ₹120 matches Ramesh; the same UTR again is ignored.
- [ ] Undo within 10 seconds removes the last entry.
- [ ] Works on a phone browser at a hosted HTTPS URL (if deployed).
- [ ] Repo contains no real keys; `.env.example` lists every variable.
