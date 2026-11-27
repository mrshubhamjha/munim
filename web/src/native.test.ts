import { describe, it, expect } from "vitest";
import { looksLikeUpiCredit } from "./native";

describe("looksLikeUpiCredit", () => {
  it.each([
    ["Rs.120.00 credited to your A/c XX4321 on 27-11-26 by UPI from R KUMAR (UPI Ref No 633412345678). -HDFC Bank", true],
    ["Dear Customer, A/c XX4321 credited with INR 500.00 on 27-Nov-26. Info: UPI/633498765432/SUNITA SHARMA/sunita.s@okicici.", true],
    ["₹1,200 received from Sunita via UPI. UTR 612345678901", true],
    ["Rs 500 debited from A/c XX4321 to VPA shop@ybl UPI Ref 611122223333", false],
    ["123456 is your OTP for UPI transaction of Rs 500. Do not share.", false],
    ["Your electricity bill of Rs 900 is due", false],
  ])("%s", (sms, expected) => expect(looksLikeUpiCredit(sms)).toBe(expected));
});
