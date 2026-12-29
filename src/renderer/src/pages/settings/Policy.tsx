import type { ReactNode } from "react";
import privacy from "../../../../../PRIVACY.md?raw";
import terms from "../../../../../TERMS.md?raw";
import { openEmail } from "./Feedback";

// Settings → Privacy Policy and Terms and Conditions: the very files in the project (PRIVACY.md and TERMS.md), so there's
// one text of each. They use headings, lists, **bold**, `code` and [links](…), and nothing else.

function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/).map((piece, i) => {
    if (piece.startsWith("**")) return <strong key={i} className="font-semibold text-ink">{piece.slice(2, -2)}</strong>;
    if (piece.startsWith("`")) return <code key={i} className="rounded-md bg-ink/[0.08] px-1.5 py-0.5 text-[0.92em]">{piece.slice(1, -1)}</code>;
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(piece);
    if (!link) return piece;
    const [, words, href] = link;
    if (href.startsWith("mailto:")) return <button key={i} onClick={() => void openEmail("gmail", "Vyse Music")} className="text-accent-ink hover:underline">{words}</button>;
    return <a key={i} href={href} target="_blank" rel="noreferrer" className="text-accent-ink hover:underline">{words}</a>;
  });
}

function Document({ text }: { text: string }) {
  const blocks = text.replace(/\r\n/g, "\n").trim().split(/\n{2,}/);
  return (
    <div className="mt-2 max-w-[70ch] select-text pl-5 text-[14px] leading-[1.7] text-ink-2">
      {blocks.map((block, i) => {
        // the page's heading says this already
        if (block.startsWith("# ")) return null;
        if (block.startsWith("## ")) return <h3 key={i} className="mb-2 mt-8 text-[16px] font-bold text-ink">{inline(block.slice(3))}</h3>;
        if (block.startsWith("- "))
          return (
            <ul key={i} className="my-3 list-disc space-y-2 pl-5 marker:text-ink-3">
              {block.split("\n").map((line, j) => <li key={j}>{inline(line.slice(2))}</li>)}
            </ul>
          );
        if (/^\*[^*].*\*$/.test(block)) return <p key={i} className="mb-5 text-[13px] text-ink-3">{block.slice(1, -1)}</p>;
        return <p key={i} className="my-3">{inline(block)}</p>;
      })}
    </div>
  );
}

export const PrivacyPolicy = () => <Document text={privacy} />;
export const Terms = () => <Document text={terms} />;
