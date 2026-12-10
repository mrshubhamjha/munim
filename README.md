# Munim: voice khata for kirana shops

**Munim lets an Indian shopkeeper keep their udhaar (credit) book by speaking in Hindi, Marathi or English, with no typing.**

Built for the Scaler × Wispr Flow "India Runs on Voice" hackathon (Livelihoods and small business).

- 🎥 Demo video (3 min): **https://youtu.be/IT0ptqhqMfM**
- 🌐 Live link: **https://munim-production-a40457a9.up.railway.app** (open in Chrome; try "⌨️ Type karein" or hold the mic)

## What it does

1. Hold the mic and say **"Ramesh ne 120 ka saaman liya, udhaar"**. Munim saves it, says *"Ramesh ke 120 rupaye udhaar likh diye. Ab kul 460 baaki."* and shows **Undo** for 10 seconds.
2. Ask **"Ramesh ka kitna baaki hai?"** or **"Total kitna udhaar hai?"** and hear the answer.
3. Say **"Ramesh ko reminder bhejo"**. WhatsApp opens with a message in the customer's language and a UPI pay link. The customer's page also shows a UPI QR code.
4. Say **"Sabko reminder bhejo"** (or "Jinka 500 se zyada baaki hai unko reminder bhejo"). Munim lists everyone who owes, highest first, with one WhatsApp button each, and marks each one ✓ as you send it. Customers with no number get a "Number jodein" button.
5. Say **"Aaj ka hisaab batao"** for the day's summary: credit given, money back, total due and the biggest dues. At closing time (9 pm by default, set in Settings) Munim shows and speaks this summary once a day if the app is open.
6. **Switch from Khatabook in a minute:** Settings → Import / Export. Munim reads:
   - Khatabook's *Customer List Report* PDF, and other apps' PDF tables (OkCredit, Vyapar party reports)
   - Excel (.xlsx and old .xls) and CSV from any app or a hand-made sheet
   - Tally masters XML (customers under *Sundry Debtors*, Tally's negative = debit = udhaar)
   - Phone contacts (.vcf) to add customers with numbers
   - **A photo of a paper khata page**, read by Google Gemini (`GEMINI_API_KEY`, free key at aistudio.google.com/apikey) or Claude vision (`LLM_API_KEY`)

   Ready-made sample files to try (fake data) are in [`demo-files/`](demo-files): a Khatabook-style Customer List PDF, an app-style balance Excel and a shop's own Excel of dated entries.

   It detects the columns (Name, Phone, You'll Get / You'll Give, Balance Dr/Cr, Date + Amount + Type, You Gave / You Got, Hindi headings), shows a preview checked against the file's own total, and imports with one tap. Existing customers are matched by phone or name, the same file can't be imported twice, and **Undo import** removes it all. **Export** downloads customers and entries as CSV that opens in Excel and imports back.
7. Paste a bank's UPI SMS (or tap **Simulate UPI payment**). Munim matches it to the customer, clears the due and ignores a UTR it has already recorded.

**Hands-free mode:** tap **🎧 Hands-free** once and just talk. Munim acts only on sentences that start with its name ("Munim, Ramesh ne 120 udhaar liya"), so normal shop chatter is ignored. After a question ("17 ya 70?") you can answer without the name. Saying just "Munim" gets "Haan ji, boliye", and "Munim, band karo" turns it off. The screen stays on while hands-free is active. It uses the browser's (or Android's) speech recognizer, because Wispr's REST API works on recorded clips, not a continuous stream.

When Munim isn't sure, it asks instead of guessing: "17 ya 70?", "Rakesh ya Ramesh?", "Naresh naya customer hai?", "Pakka 5,000?". Every entry keeps the original transcript, so you can show exactly what was said if a customer disputes it.

## Quick start

**Fastest: the ready-made image** (Intel/AMD and Apple Silicon, no clone, no build):

```bash
docker run -p 3000:3000 ghcr.io/mrshubhamjha/munim
# open http://localhost:3000
```

**From the source:**

```bash
git clone https://github.com/mrshubhamjha/munim.git
cd munim
docker compose up
# open http://localhost:3000
```

On a Mac with [Colima](https://github.com/abiosoft/colima): if the container runs but `localhost:3000` refuses to connect, restart Colima with `colima stop && colima start --port-forwarder grpc`.

`docker compose up` pulls the same image, or builds it from the folder if it can't. Keys are optional: add `-e SARVAM_API_KEY=… -e WISPR_API_KEY=…` to `docker run`, or put them in a `.env` file next to `docker-compose.yml`. Keep entries across restarts with `-v munim-data:/app/data`. Every push to `main` runs the tests, smoke-tests the image (voice command, PDF/Excel import, private demo mode, restart with a volume) and publishes it, in `.github/workflows/docker.yml`.

No `.env` file or keys are needed. On first start, Munim seeds a demo shop, **Sharma Kirana Store**, with 5 customers and their balances. Use **Chrome** for the browser speech fallback. Browsers only allow the microphone on `localhost` or HTTPS.

## Environment variables (all optional)

| Variable | What it does | Without it |
|---|---|---|
| `WISPR_API_KEY` | Speech-to-text through **Wispr Flow** | The app uses the browser's Web Speech API (`hi-IN`, `mr-IN` or `en-IN`), and the badge reads "Speech: Browser (Wispr key not set)" |
| `SARVAM_API_KEY` | Natural Hindi/Marathi/English voice replies through **Sarvam AI Bulbul** | Replies use the browser's built-in voice, which sounds more robotic |
| `SARVAM_MODEL` | Sarvam TTS model | `bulbul:v3` |
| `SARVAM_SPEAKER` | Sarvam voice name (e.g. `shubh`, `priya`, `ritu`, `aditya`) | Sarvam's default (`shubh`) |
| `LLM_API_KEY` | Anthropic API key, used only when the rule parser is unsure | Rule-based parser only (it handles the whole core flow) |
| `LLM_MODEL` | Claude model for the LLM fallback | `claude-haiku-5-5` |
| `OTP_PROVIDER` | `msg91` sends shop-login OTPs by SMS (with `MSG91_AUTH_KEY`, `MSG91_TEMPLATE_ID`) | Test mode: the OTP is shown on screen. Fine for demos, **not secure for real shops** |
| `GEMINI_API_KEY` | Google Gemini key that reads photos of a paper khata (Import); used first if set | Photo import shows "key chahiye" (unless `LLM_API_KEY` is set) |
| `AI_FIRST` | With `GEMINI_API_KEY`, **Gemini reads every sentence first** (any wording, most Indian languages, spoken bills); Munim's rules are the fallback when Gemini is slow (>6 s, with a second try after 2.5 s), busy or unsure. `off` = rules first | On when a Gemini key is set |
| `GEMINI_VISION_MODEL` | Gemini model for khata photos | `gemini-3.5-flash` |
| `LLM_VISION_MODEL` | Claude model that reads photos of a paper khata (Import), when no Gemini key | `claude-opus-5-5` |
| `RATE_LIMIT_PER_MINUTE` | Wispr/LLM requests per minute per IP | `20` |
| `RATE_LIMIT_PER_DAY` | Wispr/LLM requests per day in total | `1000` |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Voice bills get a Razorpay payment link (its QR and WhatsApp link); the bill turns **Paid ✓** by itself, and a bill put on udhaar is cleared when paid. Test keys work without KYC | Bills use the shop's own UPI QR |
| `RAZORPAY_WEBHOOK_SECRET` | Lets Razorpay tell the live site instantly (`/api/webhooks/razorpay`, event `payment_link.paid`). Without it Munim asks Razorpay every few seconds while a bill is open | Status checks only |
| `ALLOW_DEMO` | `1` lets visitors use the demo shop without logging in | Login required: the app opens on the login screen (mobile + OTP), and each account gets its own empty khata in `data/shops/` |
| `DEMO_MODE` | `per_visitor` gives every visitor a private copy of the demo shop (a cookie picks `data/demos/<id>.db`; unused copies are deleted after 7 days). The live link uses this so judges don't see each other's entries | One shared ledger in `data/munim.db` |
| `PORT` | HTTP port (hosting platforms set this) | `3000` |
| `DB_PATH` | Where the SQLite file lives | `data/munim.db` |
| `PUBLIC_URL` | Public address used in pay links inside WhatsApp messages | The address the request came in on |
| `WISPR_API_URL`, `SARVAM_API_URL` | Endpoint overrides, for tests or a proxy | The official endpoints |

Copy `.env.example` to `.env` to set them. `.env` is git-ignored.

## How Wispr Flow is used

Wispr Flow is the main speech engine, in two ways:

- **Wispr Flow's own app (no API key):** with Flow running on Mac or Windows (or its phone keyboard), click Munim's **⌨️ Type karein** box, hold **fn** and speak. Flow types the sentence in; Munim sees a whole sentence land at once, sends it by itself after a short pause, and tags the entry "heard via Wispr Flow". Turn auto-send off in Settings if you prefer to press Bhejein.
- **Wispr Flow API (`WISPR_API_KEY`):** the mic button records audio and Munim sends it to Flow's REST API with the shop's customer names as context:

1. The shopkeeper holds the mic button. The browser records with `MediaRecorder` and shows a live level meter. If the input stays quiet, it shows "Phone paas laake boliye".
2. On release, the browser converts the clip to **16 kHz mono 16-bit PCM WAV** with the Web Audio API, so the server needs no ffmpeg, and posts it to `POST /api/stt`.
3. The server calls `POST https://platform-api.wisprflow.ai/api/v1/dash/api` with `Authorization: Bearer $WISPR_API_KEY`. The key never reaches the browser. The request sends:
   - `language`: the shop's language plus English (`["hi","en"]`, `["mr","en"]` or `["en"]`), because shop talk is code-mixed.
   - `context.dictionary_context`: every customer name, tag and UPI alias, plus khata words (udhaar, baaki, jama, dedh sau…), so **Ramesh** and **Rakesh** come back spelled right.
4. The response `{ text, engine: "wispr", ms }` goes to the parser. The server logs the latency and stores it on each voice command.
5. If Wispr errors or takes longer than **8 s**, that attempt switches to browser speech and shows a small notice. Without a key, `/api/stt` returns `501 {"error":"key not set"}` and the browser path is used.

Settings has a **Speech engine: Wispr Flow / Browser** toggle, so you can compare both engines on the same sentence.

**Differences from SPEC.md, following the Wispr docs:** `language` is an array of ISO 639-1 codes, not a single value. Wispr's REST response has no confidence score, so the "Yeh suna… Sahi hai?" check for low STT confidence applies only to browser speech; for Wispr, an unclear transcript shows the same editable box through the "Samjha nahi" path. We use API-key auth from the backend rather than Wispr's client-token auth, because the key must stay on the server anyway.

## Voice replies

Every reply is spoken as well as shown.

- **With `SARVAM_API_KEY`:** the server sends the reply to Sarvam AI's Bulbul text-to-speech (`POST https://api.sarvam.ai/text-to-speech`) and the browser plays the audio. Hindi and Marathi replies are converted to Devanagari first (रमेश के 120 रुपये उधार लिख दिए), because Sarvam recommends native script. Repeated replies are cached, and calls are rate-limited.
- **Without a key, or if Sarvam fails:** the browser's own voice speaks the reply. Hindi/Marathi voices are given Devanagari text, and Munim picks the best available voice. Chrome's "Google हिन्दी" or Edge's "Microsoft Swara (Natural)" sound much better than the basic system voices.

Settings → **Jawab ki awaaz** lets you switch between Sarvam and the browser voice, choose a browser voice and speed, and play a test reply.

## Example phrases

| Say | Munim does |
|---|---|
| Ramesh ne 120 ka saaman liya, udhaar | Adds ₹120 credit |
| Ramesh ne dedh sau de diye | Records a ₹150 payment |
| Ramesh ne 120… nahi, 210 udhaar | Saves ₹210 |
| Nahi, 120 nahi, 210 | Changes the last entry to 210 |
| Galat hai / Cancel | Removes the last entry |
| Ramesh ka kitna baaki hai? | Speaks the balance |
| Total kitna udhaar hai? | Speaks the shop total |
| Ramesh ko reminder bhejo | Opens WhatsApp with the amount and a short pay link (`…/p/x7Kq2a`): the customer taps it and sees a QR for the exact amount plus a "pay with UPI app" button |
| Aaj Ramesh ko adha kilo kanda diya 30 rupya, ek kilo tamatar 50 rupya, bill bana dijiye | **Voice bill (POS):** items, quantities, ₹80 total and a UPI QR for exactly ₹80. Then "Udhaar mein likho", "Paise mil gaye" or WhatsApp the bill |
| Ramesh ka phone number change kijiye | Asks for the new number and saves it |
| Pinky ka number 98111 44455 hai / Ramesh ka number kya hai? | Saves it straight away / reads it back digit by digit |
| Sabko reminder bhejo | WhatsApp button for everyone who owes |
| Jinka 500 se zyada baaki hai unko reminder bhejo | Only those owing more than ₹500 |
| Aaj ka hisaab batao / Aaj kitna hua? | Speaks today's summary |
| रमेश ने १२० का सामान लिया | Devanagari works too |
| Sunita ne don shambhar dile | Marathi: ₹200 payment |
| Ramesh paid 200 | English |
| Ramesh ne GPay se 300 bheje / Ramesh ka total due batao / sab customers ko reminder bhej do | Hinglish: Hindi with English words mixed in (35 test sentences) |

Numbers: digits (120, १२०), Hindi/Marathi/English words 1–99, sau/shambhar/hazaar/lakh, and fractions (sava, saade, paune, dedh, dhai). "Saade teen sau" is 350 and "paune do hazaar" is 1,750.

## Running tests

```bash
npm install
npm test          # 197 tests: parseAmount, sentences, names, flow, payments, Wispr client
npm run typecheck
```

UI check with Playwright: it clicks through every screen at phone size, saves screenshots, and tests hold-to-talk with a fake mic against a mock Wispr API.

```bash
npx playwright install chromium
npm run build
npm run ui-check -- ./ui-shots path/to/speech.wav   # the WAV is optional (skip it for no mic test)
```

For local development without Docker (Node 20+):

```bash
npm run build && npm start              # http://localhost:3000
# or, in two terminals: npm run dev:server  and  npm run dev:web (http://localhost:5173)
```

## How it works

```
Browser ── hold-to-talk ──► /api/stt (Wispr Flow) ─┐
   └── or Web Speech API ──────────────────────────┤ transcript
                                                   ▼
/api/command ── rule parser (+ LLM if key set and rules unsure) ──► intent JSON
   │   customer match (Jaro-Winkler + edit distance + phonetic key)
   │   questions: amount 17/70, similar names, new customer, unusual amount
   ▼
SQLite (entries, customers, aliases, voice_commands, reminders)
```

- `server/parser/`: transliteration (Devanagari → Roman with schwa deletion), `parseAmount()`, intents and fuzzy names.
- `server/flow.ts`: the conversation. It decides whether to save, ask or answer, and keeps no session state on the server.
- `server/payments.ts`: UPI SMS parsing and matching (saved alias first, then fuzzy name, then open dues).
- `server/llm.ts`: optional Claude fallback using structured outputs, validated with zod. If anything fails, Munim keeps the rule result.
- `web/`: React + Vite, mobile-first, light and dark mode.

Money is stored as integer paise. A customer's balance is always computed from entries. Undo sets `deleted_at`, so history is kept.

## Android app (APK)

The same React app is wrapped as an Android app with Capacitor. Inside the app:

- **UPI SMS are read automatically.** A small native plugin (`android/app/src/main/java/in/munim/khata/SmsPlugin.java`) passes incoming bank SMS to Munim. UPI credits are matched to the customer and Munim asks "Ramesh ka 120 aaya, udhaar clear karein?". Payments → "Inbox se UPI SMS dikhayein" scans recent messages. SMS go only to Munim's own server for matching.
- **Voice input** uses Android's speech recognizer (WebView has no Web Speech API), or Wispr Flow when its key is set.
- **Speak without opening the app:** swipe down and tap the **"Munim bolo"** Quick Settings tile, or long-press the Munim icon → **"Bolkar likhein"** (or put that shortcut on the home screen). Munim opens already listening and stops when you finish speaking. With Settings → **"Kholte hi suno"**, phone gestures like Samsung's side-button double press or Pixel's Quick Tap ("Open app → Munim") work the same way.
- **Voice replies** use the phone's text-to-speech (usually Google's Hindi voice, free), or Sarvam if you choose it in Settings.

Build it (needs Android Studio and its SDK):

```bash
npm run build:web
MUNIM_SERVER_URL=https://<your-live-link> npx cap sync android   # or http://<laptop-LAN-IP>:3000 for testing
cd android && ./gradlew assembleDebug                           # APK: android/app/build/outputs/apk/debug/app-debug.apk
```

The APK loads the Munim server at `MUNIM_SERVER_URL`, so the phone must be able to reach it. Wispr's microphone recording needs HTTPS (the live link); Android's speech recognizer works on plain HTTP too.

## Known limits

- **UPI SMS:** in the browser, SMS are pasted or simulated, because websites can't read SMS. The Android app reads them automatically while Munim is open.
- **Chrome is recommended** for browser speech. Firefox has no speech recognition, so it shows a text box instead.
- On **Android Chrome**, the browser speech path skips the live level meter, because the mic can't be shared with speech recognition. The Wispr path keeps it.
- **WhatsApp** may not make the `upi://` link in the message tappable on every phone. The customer page's QR code always works.
- The demo shop's UPI ID `sharmakirana@okaxis` and the customer phone numbers are placeholders. Change the UPI ID in Settings.
- There is one shop and no login, by design for the hackathon.

## Deploying (optional)

**Check and deploy the live site from this folder:** `npm run live` shows which commit the live site runs and whether it is the latest; `npm run deploy` pushes to GitHub (Railway auto-deploys `main`) and waits until the new build is live; `npm run redeploy` rebuilds via the Railway CLI.

Deploy the same `Dockerfile` to Railway, Render or Fly.io. The app reads `PORT` from the environment. Set `WISPR_API_KEY` (and `LLM_API_KEY`) as platform variables, never in the repo. If you attach a volume at `/app/data`, entries survive redeploys; without one, the demo data is re-seeded. `/api/health` is available for health checks. Wispr and LLM calls are rate-limited, and when the limit is hit the app falls back to browser speech and the rules-only parser.

## License

MIT
