/*
 * Hindi/Marathi voices read Devanagari far better than Roman Hinglish
 * ("Ramesh ke 120 rupaye udhaar likh diye" sounds garbled). Before speaking
 * with a Hindi or Marathi voice, Munim's replies are converted word by word:
 * a dictionary covers every word in the reply templates, and names fall back
 * to a simple Roman → Devanagari transliteration. Digits stay as digits; the
 * voice reads them in its own language.
 */

const WORDS: Record<string, string> = {
  // Hindi reply words
  ke: "के", ka: "का", ki: "की", ko: "को", ne: "ने", se: "से", par: "पर", mein: "में", is: "इस", ya: "या", aur: "और",
  rupaye: "रुपये", rupees: "रुपये", udhaar: "उधार", likh: "लिख", diye: "दिए", diya: "दिया", di: "दी", ab: "अब", kul: "कुल",
  baaki: "बाकी", jama: "जमा", hisaab: "हिसाब", hai: "है", hain: "हैं", koi: "कोई", nahi: "नहीं", logon: "लोगों",
  bhej: "भेज", rahe: "रहे", boliye: "बोलिए", ho: "हो", gaya: "गया", theek: "ठीक", kar: "कर", pichli: "पिछली",
  hata: "हटा", hatane: "हटाने", liye: "लिए", awaaz: "आवाज़", saaf: "साफ़", aayi: "आई", dobara: "दोबारा",
  samjha: "समझा", aise: "ऐसे", liya: "लिया", naya: "नया", pakka: "पक्का", likhoon: "लिखूँ", karoon: "करूँ",
  kiske: "किसके", naam: "नाम", kitne: "कितने", yeh: "यह", suna: "सुना", sahi: "सही", kuch: "कुछ", kiya: "किया",
  mila: "मिला", zaroorat: "ज़रूरत", pehle: "पहले", darj: "दर्ज", aaya: "आया", karein: "करें", kiska: "किसका",
  haan: "हाँ", bina: "बिना", mobile: "मोबाइल", ank: "अंक",
  aaj: "आज", gaye: "गए", wapas: "वापस", aaye: "आए", hui: "हुई", sabse: "सबसे", zyada: "ज़्यादा", har: "हर",
  dabaiye: "दबाइए", kisi: "किसी", whatsapp: "व्हाट्सऐप",
  // Marathi reply words
  yanche: "यांचे", yanchi: "यांची", yancha: "यांचा", yanna: "यांना", lihile: "लिहिले", ata: "आता", ekun: "एकूण",
  hisheb: "हिशेब", aahe: "आहे", aahet: "आहेत", kahi: "काही", lokanvar: "लोकांवर", pathvat: "पाठवत", sanga: "सांगा",
  kiva: "किंवा", mhana: "म्हणा", zala: "झाला", kele: "केले", magchi: "मागची", kadhli: "काढली", kadhnyasathi: "काढण्यासाठी",
  aawaj: "आवाज", spashta: "स्पष्ट", aala: "आला", punha: "पुन्हा", bola: "बोला", samajla: "समजला", asa: "असा",
  ghetla: "घेतला", navin: "नवीन", nakki: "नक्की", lihu: "लिहू", karu: "करू", konachya: "कोणाच्या",
  naavane: "नावाने", kiti: "किती", he: "हे", aikla: "ऐकला", barobar: "बरोबर", sapadla: "सापडला", sapadli: "सापडली",
  navacha: "नावाचा", adhich: "आधीच", nondle: "नोंदले", aale: "आले", karayche: "करायचे", konache: "कोणाचे",
  madhe: "मध्ये", nako: "नको",
  gele: "गेले", parat: "परत", sarvat: "सर्वात", jasta: "जास्त", pratyek: "प्रत्येक", navavar: "नावावर", dabaa: "दाबा",
  lokanna: "लोकांना", zali: "झाली", peksha: "पेक्षा", konachi: "कोणाची",
  // English loanwords used in both
  customer: "कस्टमर", reminder: "रिमाइंडर", entry: "एंट्री", number: "नंबर", skip: "स्किप", save: "सेव",
  payment: "पेमेंट", clear: "क्लियर", advance: "एडवांस", total: "टोटल", sms: "एसएमएस", amount: "अमाउंट", upi: "यूपीआई",
  // bills, payments and common kirana items
  bill: "बिल", qr: "क्यूआर", pay: "पे", scan: "स्कैन", link: "लिंक", app: "ऐप",
  kilo: "किलो", gram: "ग्राम", litre: "लीटर", packet: "पैकेट", dozen: "दर्जन", aadha: "आधा", adha: "आधा", pav: "पाव", dedh: "डेढ़",
  tamatar: "टमाटर", kanda: "कांदा", pyaz: "प्याज़", pyaaz: "प्याज़", aloo: "आलू", doodh: "दूध", aata: "आटा", atta: "आटा",
  cheeni: "चीनी", chawal: "चावल", dal: "दाल", daal: "दाल", tel: "तेल", anda: "अंडा", ande: "अंडे", maggi: "मैगी", sabun: "साबुन",
  chai: "चाय", patti: "पत्ती", namak: "नमक", bread: "ब्रेड", biscuit: "बिस्किट", saaman: "सामान", samaan: "सामान",
  // hands-free prompts
  hands: "हैंड्स", free: "फ्री", chalu: "चालू", band: "बंद", munim: "मुनीम", bolkar: "बोलकर", mhanun: "म्हणून",
  // common name parts and titles
  didi: "दीदी", bhai: "भाई", ji: "जी", ramesh: "रमेश", rakesh: "राकेश", sunita: "सुनीता", pinky: "पिंकी",
  imran: "इमरान", naresh: "नरेश", suresh: "सुरेश", mahesh: "महेश", kumar: "कुमार", sharma: "शर्मा",
  sharmakirana: "शर्मा किराना", kirana: "किराना", store: "स्टोर",
};

const CONS: Array<[string, string]> = [
  ["chh", "छ"], ["kh", "ख"], ["gh", "घ"], ["ch", "च"], ["jh", "झ"], ["th", "थ"], ["dh", "ध"], ["ph", "फ"], ["bh", "भ"], ["sh", "श"],
  ["k", "क"], ["g", "ग"], ["c", "क"], ["j", "ज"], ["t", "त"], ["d", "द"], ["n", "न"], ["p", "प"], ["f", "फ़"], ["b", "ब"],
  ["m", "म"], ["y", "य"], ["r", "र"], ["l", "ल"], ["v", "व"], ["w", "व"], ["s", "स"], ["h", "ह"], ["z", "ज़"], ["q", "क"], ["x", "क्स"],
];
const VOW: Array<[string, string, string]> = [ // roman, independent, matra
  ["aa", "आ", "ा"], ["ee", "ई", "ी"], ["ii", "ई", "ी"], ["oo", "ऊ", "ू"], ["uu", "ऊ", "ू"], ["ai", "ऐ", "ै"], ["au", "औ", "ौ"],
  ["a", "अ", ""], ["e", "ए", "े"], ["i", "इ", "ि"], ["o", "ओ", "ो"], ["u", "उ", "ु"],
];
const HALANT = "्";

/** Rough Roman → Devanagari for names not in the dictionary ("Naresh" → "नरेश"). */
export function romanToDevanagari(word: string): string {
  const w = word.toLowerCase();
  let out = "";
  let i = 0;
  let prevCons = false;
  while (i < w.length) {
    const cons = CONS.find(([r]) => w.startsWith(r, i));
    if (cons) {
      if (prevCons) out += HALANT;
      out += cons[1];
      i += cons[0].length;
      prevCons = true;
      continue;
    }
    // final "y" after a consonant sounds like "ee" (Pinky)
    const vow = VOW.find(([r]) => w.startsWith(r, i));
    if (vow) {
      const atEnd = i + vow[0].length >= w.length;
      if (prevCons) out += vow[0] === "a" && atEnd ? "ा" : vow[2]; // final "a" is long in names (Sunita)
      else out += vow[1];
      i += vow[0].length;
      prevCons = false;
      continue;
    }
    out += w[i];
    i++;
    prevCons = false;
  }
  return out.replace(/्य$/, "ी");
}

/** Convert a Roman Hindi/Marathi reply to Devanagari for a Hindi/Marathi voice. */
export function toDevanagariSpeech(text: string): string {
  return text
    .replace(/\b(\d{5}) (\d{5})\b/g, (_, a: string, b: string) => `${a.split("").join(" ")}, ${b.split("").join(" ")}`) // phone: digit by digit
    .replace(/(\d),(?=\d)/g, "$1") // "1,770" → "1770" so it isn't read as "comma"
    .replace(/[A-Za-z]+/g, (word) => WORDS[word.toLowerCase()] ?? romanToDevanagari(word));
}
