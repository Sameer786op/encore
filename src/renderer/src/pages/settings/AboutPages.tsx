import type { ReactNode } from "react";
import { ExternalLink } from "lucide-react";
import { CONTACT_EMAIL, ISSUES, MAKER, RELEASES, SOURCE_CODE, WEBSITE } from "@shared/about";
import { Logo } from "@/components/Logo";
import { openSettings } from "@/nav/settings";
import { CopyButton, openEmail, useAbout } from "./Feedback";
import { Card, Row } from "./parts";

// Settings → About us and Contact us.

const BUTTON = "glass-control pressable inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-[13px] font-medium hover:brightness-125";

function Out({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={BUTTON}>
      {children} <ExternalLink className="size-3.5" />
    </a>
  );
}

export function AboutUs() {
  const about = useAbout();
  return (
    <div className="mt-5">
      <div className="mb-6 flex items-center gap-4 pl-5">
        <Logo className="size-12 shrink-0" />
        <div>
          <div className="text-[16px] font-bold">Vyse Music</div>
          <div className="text-[13.5px] text-ink-2">Made by {MAKER}</div>
        </div>
      </div>
      <div className="mb-6 max-w-[62ch] space-y-3 pl-5 text-[14px] leading-relaxed text-ink-2">
        <p>Vyse Music is a free music player for Windows and Android. There's nothing to buy, and no ads of its own.</p>
        <p>Your library, history and settings stay on your own computer or phone. Vyse Music has no server to send them to.</p>
        <p>It's an independent, open-source project. It isn't made by or connected with Google, YouTube, Spotify or Apple.</p>
      </div>
      <Card>
        <Row title={about ? `Version ${about.version}` : "Version"} body="What changed in each version.">
          <Out href={RELEASES}>What's new</Out>
        </Row>
        <Row title="Website" body="What Vyse Music does, and where to get it.">
          <Out href={WEBSITE}>Open</Out>
        </Row>
        <Row title="Source code" body="Open to everyone on GitHub, under the MIT License.">
          <Out href={SOURCE_CODE}>Open</Out>
        </Row>
      </Card>
    </div>
  );
}

export function ContactUs() {
  return (
    <div className="mt-5">
      <p className="mb-5 max-w-[62ch] pl-5 text-[14px] leading-relaxed text-ink-2">
        For questions, problems, and complaints about your data or about copyright, write to {MAKER}, who makes Vyse Music.
      </p>
      <Card>
        <Row title="Email" body={<span className="select-text text-[13.5px] text-ink">{CONTACT_EMAIL}</span>}>
          <div className="flex flex-wrap justify-end gap-2">
            <CopyButton text={CONTACT_EMAIL} label="Copy" />
            <button onClick={() => void openEmail("gmail", "Vyse Music")} className={BUTTON}>
              Open in Gmail
            </button>
          </div>
        </Row>
        <Row title="Something not working?" body="Feedback adds which version you have, so it's easier to find what's wrong.">
          <button onClick={() => openSettings("feedback")} className={BUTTON}>
            Write feedback
          </button>
        </Row>
        <Row title="GitHub" body="Report a problem where everyone can see and follow it. You need a GitHub account.">
          <Out href={ISSUES}>Open</Out>
        </Row>
      </Card>
    </div>
  );
}
