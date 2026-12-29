import { describe, expect, it } from "vitest";
import { CONTACT_EMAIL, windowsName } from "./about";
import { feedbackBody, feedbackSubject, LONGEST_LINK, mailTo } from "./feedback";

const about = { version: "1.2.3", system: "Windows 11 (build 26320)" };

describe("feedback", () => {
  it("says which copy it's about, under what they wrote", () => {
    expect(feedbackBody("  It stops.\nEvery time. ", about)).toBe("It stops.\nEvery time.\n\n--\nVyse Music 1.2.3, Windows 11 (build 26320)");
  });

  it("opens an email with the words in it", () => {
    const { url, paste } = mailTo("gmail", feedbackSubject("problem"), "50% & more?\nगाना नहीं चलता");
    const q = new URL(url).searchParams;
    expect(paste).toBe(false);
    expect([q.get("to"), q.get("su"), q.get("body")]).toEqual([CONTACT_EMAIL, "Vyse Music: something's wrong", "50% & more?\r\nगाना नहीं चलता"]);
    const mail = new URL(mailTo("app", "A & B", "one\ntwo").url);
    expect([mail.protocol, mail.pathname, mail.searchParams.get("subject"), mail.searchParams.get("body")]).toEqual(["mailto:", CONTACT_EMAIL, "A & B", "one\r\ntwo"]);
  });

  it("has a long message pasted in, as Windows won't open so long an address", () => {
    for (const way of ["gmail", "app"] as const) {
      const long = mailTo(way, "Subject", "नमस्ते ".repeat(200));
      expect(long.paste).toBe(true);
      expect(long.url.length).toBeLessThanOrEqual(LONGEST_LINK);
      expect(decodeURIComponent(long.url)).toContain("Ctrl+V");
    }
  });

  it("knows Windows 11 from 10", () => {
    expect([windowsName("10.0.26320"), windowsName("10.0.19045"), windowsName("")]).toEqual(["Windows 11 (build 26320)", "Windows 10 (build 19045)", "Windows"]);
  });
});
