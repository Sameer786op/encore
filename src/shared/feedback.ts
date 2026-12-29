import { CONTACT_EMAIL, type AppAbout } from "./about";

// Feedback goes by email, written here and sent by the person themselves: Vyse Music has no server to send it to.

export type FeedbackKind = "problem" | "idea" | "other";
/** Gmail in the browser, or whatever Windows opens for an email */
export type MailWay = "gmail" | "app";
/** "copied": it's too long for a link, so it's on the clipboard, to be pasted into the email that opened */
export type MailResult = "opened" | "copied";

/** Windows won't open a longer address (2081 characters), and an email's words travel in it */
export const LONGEST_LINK = 2000;
export const LONGEST_MESSAGE = 6000;

const SUBJECTS: Record<FeedbackKind, string> = { problem: "Vyse Music: something's wrong", idea: "Vyse Music: an idea", other: "Vyse Music: feedback" };

export const feedbackSubject = (kind: FeedbackKind) => SUBJECTS[kind];

/** what they wrote, with which copy it's about */
export const feedbackBody = (text: string, about: AppAbout) => `${text.trim()}\n\n--\nVyse Music ${about.version}, ${about.system}`;

function link(way: MailWay, subject: string, body: string): string {
  const [s, b] = [subject, body.replace(/\r?\n/g, "\r\n")].map(encodeURIComponent);
  if (way === "gmail") return `https://mail.google.com/mail/?view=cm&fs=1&to=${CONTACT_EMAIL}&su=${s}${b && `&body=${b}`}`;
  return `mailto:${CONTACT_EMAIL}?subject=${s}${b && `&body=${b}`}`;
}

/** the address that opens the email; `paste` when the words have to be pasted in instead */
export function mailTo(way: MailWay, subject: string, body: string): { url: string; paste: boolean } {
  const url = link(way, subject, body);
  return url.length <= LONGEST_LINK ? { url, paste: false } : { url: link(way, subject, "(Press Ctrl+V here to paste your message)"), paste: true };
}
