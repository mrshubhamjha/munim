import { describe, it, expect } from "vitest";
import { toDevanagariSpeech, romanToDevanagari } from "./speechText";

describe("speech text for Hindi/Marathi voices", () => {
  it.each([
    ["Ramesh ke 120 rupaye udhaar likh diye. Ab kul 460 baaki.", "रमेश के 120 रुपये उधार लिख दिए. अब कुल 460 बाकी."],
    ["Kul 1,770 rupaye udhaar baaki hai, 4 logon par.", "कुल 1770 रुपये उधार बाकी है, 4 लोगों पर."],
    ["Rakesh ya Ramesh?", "राकेश या रमेश?"],
    ["Naresh naya customer hai? Number boliye ya skip boliye.", "नरेश नया कस्टमर है? नंबर बोलिए या स्किप बोलिए."],
    ["Awaaz saaf nahi aayi, dobara boliye.", "आवाज़ साफ़ नहीं आई, दोबारा बोलिए."],
    ["Hands-free chalu. Munim bolkar boliye.", "हैंड्स-फ्री चालू. मुनीम बोलकर बोलिए."],
    ["Hands-free band.", "हैंड्स-फ्री बंद."],
    ["Sunita didi yanchi 1,200 rupaye baaki aahe.", "सुनीता दीदी यांची 1200 रुपये बाकी आहे."],
  ])("%s", (a, b) => expect(toDevanagariSpeech(a)).toBe(b));

  it("transliterates unknown names", () => {
    expect(["Naresh", "Kavita", "Anil", "Deepak"].map(romanToDevanagari)).toEqual(["नरेश", "कविता", "अनिल", "दीपक"]);
  });
});

describe("phone numbers in speech", () => {
  it("are read digit by digit", async () => {
    const { toDevanagariSpeech } = await import("./speechText");
    expect(toDevanagariSpeech("Ramesh ka number 98111 22233 hai.")).toContain("9 8 1 1 1, 2 2 2 3 3");
  });
});

describe("bill words in speech", () => {
  it("says bill, QR, pay and kirana items properly", async () => {
    const { toDevanagariSpeech } = await import("./speechText");
    expect(toDevanagariSpeech("Ramesh ka bill: aadha kilo Tamatar 30, aadha kilo Kanda 50. QR se pay karein")).toBe("रमेश का बिल: आधा किलो टमाटर 30, आधा किलो कांदा 50. क्यूआर से पे करें");
  });
});
