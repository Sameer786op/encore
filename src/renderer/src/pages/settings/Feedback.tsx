import { useEffect, useId, useState } from "react";
import { Check, Copy } from "lucide-react";
import { create } from "zustand";
import { CONTACT_EMAIL, MAKER, type AppAbout } from "@shared/about";
import { feedbackBody, feedbackSubject, LONGEST_MESSAGE, type FeedbackKind, type MailWay } from "@shared/feedback";
import { Segmented } from "@/components/common";
import { toast } from "@/ui/toast";
import { Card } from "./parts";

// Settings → Feedback: what someone writes here opens as an email to whoever makes Vyse Music, and they send it themselves.

/** kept while they look round the rest of the app */
const useDraft = create<{ kind: FeedbackKind; text: string }>(() => ({ kind: "problem", text: "" }));

const KINDS: { value: FeedbackKind; label: string; ask: string; hint: string }[] = [
  { value: "problem", label: "Something's wrong", ask: "What happened?", hint: "What you did, what you expected, and what happened instead." },
  { value: "idea", label: "An idea", ask: "What would make Vyse Music better?", hint: "What you'd like to do, and what's in the way today." },
  { value: "other", label: "Something else", ask: "What's on your mind?", hint: "Anything you'd like to say." },
];

export function useAbout(): AppAbout | null {
  const [about, setAbout] = useState<AppAbout | null>(null);
  useEffect(() => void window.encore.app.about().then(setAbout), []);
  return about;
}

export async function openEmail(way: MailWay, subject: string, body = ""): Promise<void> {
  try {
    if ((await window.encore.app.writeEmail(way, subject, body)) === "copied") toast("Your message is long, so it's copied. Press Ctrl+V in the email.", { durationMs: 9000 });
  } catch {
    toast(`No email app opened. Use Gmail, or write to ${CONTACT_EMAIL}`, { kind: "error", durationMs: 9000 });
  }
}

/** a button that copies something, and says it did */
export function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button
      disabled={!text}
      onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true), () => toast("Couldn't copy it", { kind: "error" }))}
      className="glass-control pressable inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-[13px] font-medium hover:brightness-125 disabled:opacity-40"
    >
      {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
      <span aria-live="polite">{copied ? "Copied" : label}</span>
    </button>
  );
}

export function Feedback() {
  const { kind, text } = useDraft();
  const about = useAbout();
  const box = useId();
  const { ask, hint } = KINDS.find((k) => k.value === kind)!;
  const message = text.trim() && about ? feedbackBody(text, about) : "";
  const send = (way: MailWay) => void openEmail(way, feedbackSubject(kind), message);

  return (
    <div className="mt-5">
      <p className="mb-5 pl-5 text-[14px] leading-relaxed text-ink-2">Tell {MAKER} what's wrong or what's missing. You write it here and send it as an email.</p>
      <Card>
        <div className="py-5">
          <Segmented label="What it's about" value={kind} options={KINDS} onChange={(next) => useDraft.setState({ kind: next })} />
          <label htmlFor={box} className="mt-5 block text-[14px] font-semibold">
            {ask}
          </label>
          <textarea
            id={box}
            value={text}
            onChange={(e) => useDraft.setState({ text: e.target.value })}
            placeholder={hint}
            maxLength={LONGEST_MESSAGE}
            rows={6}
            className="mt-2 block w-full resize-y rounded-[14px] border border-transparent bg-[var(--well)] px-3.5 py-3 text-[14px] leading-relaxed text-ink outline-none placeholder:text-ink-3 focus:border-accent/60"
          />
          <p className="mt-2.5 text-[12.5px] leading-relaxed text-ink-3">
            {about && `This is added at the end: Vyse Music ${about.version}, ${about.system}. `}
            Nothing is sent until you press Send in the email.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            <button disabled={!message} onClick={() => send("gmail")} className="molten pressable rounded-full px-5 py-2 text-[13.5px] font-semibold hover:brightness-105 disabled:opacity-40">
              Open in Gmail
            </button>
            <button
              disabled={!message}
              onClick={() => send("app")}
              className="glass-control pressable rounded-full px-4 py-1.5 text-[13px] font-medium hover:brightness-125 disabled:opacity-40"
            >
              Open in my email app
            </button>
            <CopyButton text={message} label="Copy message" />
          </div>
        </div>
      </Card>
    </div>
  );
}
