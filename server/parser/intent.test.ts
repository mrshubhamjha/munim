import { describe, it, expect } from "vitest";
import { parseCommand } from "./intent";
import { transliterate } from "./translit";

const names = ["Ramesh", "Rakesh", "Sunita didi", "Pinky", "Imran bhai", "R KUMAR"];
const p = (s: string) => parseCommand(s, names);

const sentences: Array<[string, Partial<ReturnType<typeof parseCommand>>]> = [
  ["Ramesh ne 120 ka saaman liya, udhaar", { intent: "add_credit", customer_name: "Ramesh", amount: 120 }],
  ["Ramesh ne 120 udhaar liya", { intent: "add_credit", customer_name: "Ramesh", amount: 120 }],
  ["Ramesh ne 100 de diye", { intent: "record_payment", customer_name: "Ramesh", amount: 100 }],
  ["Ramesh ne dedh sau de diye", { intent: "record_payment", customer_name: "Ramesh", amount: 150 }],
  ["Ramesh ka kitna baaki hai?", { intent: "ask_balance", customer_name: "Ramesh" }],
  ["Total kitna udhaar hai?", { intent: "ask_total", customer_name: null }],
  ["Ramesh ko reminder bhejo", { intent: "send_reminder", customer_name: "Ramesh" }],
  ["Nahi, 120 nahi, 210", { intent: "correction", amount: 210 }],
  ["Galat hai", { intent: "undo" }],
  ["Cancel", { intent: "undo" }],
  ["Ramesh ne 120... nahi, 210 udhaar", { intent: "add_credit", customer_name: "Ramesh", amount: 210 }],
  ["Rakes ne 50 liya", { intent: "add_credit", customer_name: "Rakes", amount: 50 }],
  ["Naresh ne 80 liya", { intent: "add_credit", customer_name: "Naresh", amount: 80 }],
  ["Ramesh ne ek sau bees ka saaman liya", { intent: "add_credit", customer_name: "Ramesh", amount: 120 }],
  ["रमेश ने १२० का सामान लिया", { intent: "add_credit", customer_name: "Ramesh", amount: 120 }],
  ["रमेश का कितना बाकी है", { intent: "ask_balance", customer_name: "Ramesh" }],
  ["Sunita didi ne 500 jama kiye", { intent: "record_payment", customer_name: "Sunita Didi", amount: 500 }],
  ["Pinky ne paanch sau udhaar liya", { intent: "add_credit", customer_name: "Pinky", amount: 500 }],
  ["Ramesh ne teen hajar ghetla", { intent: "add_credit", customer_name: "Ramesh", amount: 3000 }],
  ["Sunita ne don shambhar dile", { intent: "record_payment", customer_name: "Sunita", amount: 200 }],
  ["Ramesh ki kiti baaki aahe", { intent: "ask_balance", customer_name: "Ramesh" }],
  ["ekun kiti udhaar aahe", { intent: "ask_total" }],
  ["Sunitala reminder pathva", { intent: "send_reminder", customer_name: "Sunita" }],
  ["Ramesh paid 200", { intent: "record_payment", customer_name: "Ramesh", amount: 200 }],
  ["Ramesh took 150 on credit", { intent: "add_credit", customer_name: "Ramesh", amount: 150 }],
  ["how much does Ramesh owe, what is the balance", { intent: "ask_balance", customer_name: "Ramesh" }],
  ["send reminder to Rakesh", { intent: "send_reminder", customer_name: "Rakesh" }],
  ["chashme wala Ramesh ne 40 liya", { intent: "add_credit", customer_name: "Ramesh", customer_tag: "chashme wala", amount: 40 }],
  ["Imran bhai ne dhai sau ka saaman liya", { intent: "add_credit", customer_name: "Imran Bhai", amount: 250 }],
  ["Ramesh ne sattar rupaye liye", { intent: "add_credit", customer_name: "Ramesh", amount: 70, amount_alternatives: [70, 17] }],
  ["haan", { intent: "confirm_yes" }],
  ["haan ji theek hai", { intent: "confirm_yes" }],
  ["nahi", { intent: "confirm_no" }],
  ["barobar", { intent: "confirm_yes" }],
  ["nako", { intent: "confirm_no" }],
  ["yaad dilao Pinky ko", { intent: "send_reminder", customer_name: "Pinky" }],
  ["Ramesh ka 120 likh do", { intent: "add_credit", customer_name: "Ramesh", amount: 120 }],
  ["Ramesh se 300 mile", { intent: "record_payment", customer_name: "Ramesh", amount: 300 }],
  ["pichli entry hata do", { intent: "undo" }],
  ["aaj mausam accha hai", { intent: "unknown" }],
  ["Ramesh ko whatsapp par reminder bhejiye", { intent: "send_reminder", customer_name: "Ramesh" }],
  ["रमेश को व्हाट्सएप पर रिमाइंडर भेजिए", { intent: "send_reminder", customer_name: "Ramesh" }],
  ["रमेश को रिमाइंडर भेजो", { intent: "send_reminder", customer_name: "Ramesh" }],
  ["Ramesh ko message bhej do", { intent: "send_reminder", customer_name: "Ramesh" }],
  ["रमेश को मैसेज भेज दो", { intent: "send_reminder", customer_name: "Ramesh" }],
  ["Pinky ko watsapp karo", { intent: "send_reminder", customer_name: "Pinky" }],
  ["टोटल कितना उधार है", { intent: "ask_total" }],
  ["रमेश का बैलेंस कितना है", { intent: "ask_balance", customer_name: "Ramesh" }],
  ["कैंसल", { intent: "undo" }],
  ["₹120 रमेश के नाम पर लिख दो", { intent: "add_credit", customer_name: "Ramesh", amount: 120, note: null }],
  ["रमेश ने 120 रुपए उधार लिए", { intent: "add_credit", customer_name: "Ramesh", amount: 120, note: null }],
];

describe("parseCommand: whole sentences", () => {
  it.each(sentences)("%s", (input, expected) => {
    expect(p(input)).toMatchObject(expected);
  });

  it("has at least 20 sentence cases", () => expect(sentences.length).toBeGreaterThanOrEqual(20));

  it("is confident on a clear entry", () => {
    expect(p("Ramesh ne 120 ka saaman liya, udhaar").confidence).toBeGreaterThanOrEqual(0.8);
  });
  it("is unsure when two amounts appear with no correction", () => {
    expect(p("Ramesh ne 2 kilo cheeni 120 liya").confidence).toBeLessThan(0.8);
  });
  it("is unsure on a confusable number", () => {
    expect(p("Ramesh ne sattar rupaye liye").confidence).toBeLessThan(0.8);
  });
  it("keeps the note", () => {
    expect(p("Ramesh ne 120 ka saaman liya, udhaar").note).toBe("saaman");
  });
  it("empty text is unknown", () => expect(p("").intent).toBe("unknown"));
});

describe("transliterate", () => {
  it.each([
    ["रमेश", "ramesh"],
    ["राकेश", "raakesh"],
    ["उधार", "udhaar"],
    ["उनतीस", "untees"],
    ["इमरान", "imraan"],
    ["कमल", "kamal"],
    ["सत्रह", "satrah"],
    ["बहत्तर", "bahattar"],
    ["हज़ार", "hazaar"],
    ["१२०", "120"],
  ])("%s → %s", (a, b) => expect(transliterate(a)).toBe(b));
});

describe("bulk reminders and daily summary", () => {
  const cases: Array<[string, Partial<ReturnType<typeof parseCommand>>]> = [
    ["Sabko reminder bhejo", { intent: "remind_all", amount: null }],
    ["sab ko reminder bhej do", { intent: "remind_all", amount: null }],
    ["Sabhi ko yaad dilao", { intent: "remind_all" }],
    ["Jinka 500 se zyada baaki hai unko reminder bhejo", { intent: "remind_all", amount: 500 }],
    ["सबको रिमाइंडर भेजो", { intent: "remind_all" }],
    ["Sagalyana aathvan pathva", { intent: "remind_all" }],
    ["Send a reminder to everyone", { intent: "remind_all" }],
    ["Ramesh ko reminder bhejo", { intent: "send_reminder", customer_name: "Ramesh" }],
    ["Aaj ka hisaab batao", { intent: "ask_summary" }],
    ["Aaj kitna hua?", { intent: "ask_summary" }],
    ["Aaj kitna udhaar gaya?", { intent: "ask_summary" }],
    ["आज का हिसाब बताओ", { intent: "ask_summary" }],
    ["Din ka summary", { intent: "ask_summary" }],
    ["Aajcha hisheb sanga", { intent: "ask_summary" }],
    ["Today's summary", { intent: "ask_summary" }],
    ["Total kitna udhaar hai?", { intent: "ask_total" }],
    ["Ramesh ka kitna baaki hai?", { intent: "ask_balance", customer_name: "Ramesh" }],
    ["Aaj Ramesh ne 120 udhaar liya", { intent: "add_credit", customer_name: "Ramesh", amount: 120 }],
  ];
  for (const [text, want] of cases) {
    it(text, () => expect(p(text)).toMatchObject(want));
  }
});

describe("phone numbers by voice", () => {
  const cases: Array<[string, Partial<ReturnType<typeof parseCommand>>]> = [
    ["Ramesh ka phone number change kijiye", { intent: "set_phone", customer_name: "Ramesh", note: null, amount: null }],
    ["Ramesh ka number 98111 22233 hai", { intent: "set_phone", customer_name: "Ramesh", note: "9811122233", amount: null }],
    ["Pinky ka mobile number nau aath ek ek ek do do do teen teen hai", { intent: "set_phone", customer_name: "Pinky", note: "9811122233" }],
    ["रमेश का फोन नंबर बदलो", { intent: "set_phone", customer_name: "Ramesh" }],
    ["Ramesh ka number kya hai?", { intent: "set_phone", customer_name: "Ramesh", note: null }],
    ["Sunita didi cha number badla", { intent: "set_phone", customer_name: "Sunita Didi" }],
    ["Ramesh ko whatsapp par reminder bhejiye", { intent: "send_reminder", customer_name: "Ramesh" }],
    ["Ramesh ne 120 udhaar liya", { intent: "add_credit", amount: 120 }],
  ];
  for (const [text, want] of cases) it(text, () => expect(p(text)).toMatchObject(want));
});

// Hinglish: Hindi sentences with English words mixed in, the way shopkeepers actually talk.
describe("Hinglish", () => {
  const cases: Array<[string, string, string | null, number | null]> = [
    ["Ramesh ne 120 ka credit liya", "add_credit", "Ramesh", 120],
    ["Ramesh ko 120 credit mein de do", "add_credit", "Ramesh", 120],
    ["Ramesh ka 120 add karo", "add_credit", "Ramesh", 120],
    ["add 120 to Ramesh's account", "add_credit", "Ramesh", 120],
    ["Ramesh took 50 rupees ka saaman", "add_credit", "Ramesh", 50],
    ["Sunita didi ne 500 ka maal liya on credit", "add_credit", "Sunita Didi", 500],
    ["Imran bhai ne two hundred ka saaman liya", "add_credit", "Imran Bhai", 200],
    ["Rakesh ka khata mein 75 likh do", "add_credit", "Rakesh", 75],
    ["Ramesh ne 200 pay kar diye", "record_payment", "Ramesh", 200],
    ["Ramesh ne 200 ka payment kiya", "record_payment", "Ramesh", 200],
    ["Ramesh se 200 receive hua", "record_payment", "Ramesh", 200],
    ["Ramesh paid 200 rupees", "record_payment", "Ramesh", 200],
    ["Ramesh ne GPay se 300 bheje", "record_payment", "Ramesh", 300],
    ["Rakesh ne PhonePe pe 150 transfer kiye", "record_payment", "Rakesh", 150],
    ["Pinky ne fifty rupees diye", "record_payment", "Pinky", 50],
    ["Ramesh ka balance kitna hai", "ask_balance", "Ramesh", null],
    ["Ramesh ka total due batao", "ask_balance", "Ramesh", null],
    ["how much does Ramesh owe", "ask_balance", "Ramesh", null],
    ["total outstanding kitna hai", "ask_total", null, null],
    ["sabka total batao", "ask_total", null, null],
    ["Ramesh ko payment reminder send karo", "send_reminder", "Ramesh", null],
    ["send reminder to Ramesh", "send_reminder", "Ramesh", null],
    ["Ramesh ko WhatsApp kar do", "send_reminder", "Ramesh", null],
    ["send reminder to everyone", "remind_all", null, null],
    ["sab customers ko reminder bhej do", "remind_all", null, null],
    ["aaj ka total collection kitna hua", "ask_summary", null, null],
    ["today ka summary do", "ask_summary", null, null],
    ["last entry delete karo", "undo", null, null],
    ["galti ho gayi, cancel kar do", "undo", null, null],
    ["nahi 120 nahi 210 kar do", "correction", null, 210],
    ["Ramesh ka number update karo", "set_phone", "Ramesh", null],
    ["update Ramesh number to 9811122233", "set_phone", "Ramesh", null],
    ["yes", "confirm_yes", null, null],
    ["haan ok", "confirm_yes", null, null],
    ["no", "confirm_no", null, null],
  ];
  for (const [text, intent, name, amount] of cases) {
    it(text, () => {
      const r = p(text);
      expect(r.intent).toBe(intent);
      if (name !== null) expect(r.customer_name).toBe(name);
      if (amount !== null) expect(r.amount).toBe(amount);
    });
  }
});

describe("parseBill", async () => {
  const { parseBill } = await import("./bill");
  const items = (t: string) => parseBill(t, ["Ramesh", "Sunita didi"]).items.map((i) => [i.name, i.qty, i.unit, i.amount]);
  it("units and fractions", () => {
    expect(items("aaj ramesh ko adha kilo kanda dia 30 rupya ek kilo tamatar dia 50 rupya bill bana dijiye")).toEqual([["Kanda", 0.5, "kg", 30], ["Tamatar", 1, "kg", 50]]);
    expect(items("bill banao: 250 gram chai patti 120, pav kilo cheeni 15")).toEqual([["Chai patti", 250, "g", 120], ["Cheeni", 0.25, "kg", 15]]);
    expect(items("Sunita didi ka bill, dedh kilo aata 75 rupaye aur 6 anda 42 rupaye")).toEqual([["Aata", 1.5, "kg", 75], ["Anda", 6, null, 42]]);
  });
  it("Devanagari", () => {
    expect(items("आज रमेश को आधा किलो कांदा दिया 30 रुपया एक किलो टमाटर दिया 50 रुपया बिल बना दीजिए").map((x) => x.slice(1))).toEqual([[0.5, "kg", 30], [1, "kg", 50]]);
  });
});

describe("more payment words", () => {
  it.each(["Sunita didi ne aaj 300 return kiye", "Ramesh ne 200 returned", "Ramesh ne 150 lautaye", "Ramesh ne apna 340 settle kar diya"])("%s → payment", (t) => {
    expect(parseCommand(t).intent).toBe("record_payment");
  });
});
