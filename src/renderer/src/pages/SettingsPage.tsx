import { lazy, Suspense, useEffect, useRef, type ComponentType, type CSSProperties } from "react";
import { motion } from "motion/react";
import {
  AudioLines,
  Bell,
  Disc3,
  FileText,
  Info,
  Keyboard,
  Link2,
  ListMusic,
  type LucideIcon,
  Mail,
  MessageSquareText,
  MicVocal,
  Palette,
  PictureInPicture2,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import { PageTitle } from "@/components/common";
import { navigate, type SettingsSection } from "@/nav/store";
import { useUpdates } from "@/ui/updates";
import { cn } from "@/lib/cn";
import { AboutUs, ContactUs } from "./settings/AboutPages";
import { AccountSettings } from "./settings/AccountSettings";
import { AppearanceSettings } from "./settings/AppearanceSettings";
import { DiscordSettings } from "./settings/DiscordSettings";
import { Feedback } from "./settings/Feedback";
import { GeneralSettings } from "./settings/GeneralSettings";
import { LyricsSettings } from "./settings/LyricsSettings";
import { MiniPlayerSettings } from "./settings/MiniPlayerSettings";
import { NotificationSettings } from "./settings/NotificationSettings";
import { Group } from "./settings/parts";
import { PlaybackSettings } from "./settings/PlaybackSettings";
import { ScrobbleSettings } from "./settings/ScrobbleSettings";
import { GlobalShortcutSettings, ShortcutSettings } from "./settings/ShortcutSettings";
import { SoundSettings } from "./settings/SoundSettings";
import { SourceSettings } from "./settings/SourceSettings";

// Settings: its parts are listed on the left, one is open on the right under its heading, and subheadings group what's
// in it. Feedback, the policies and who makes Vyse Music are at the bottom of the list.

const PrivacyPolicy = lazy(() => import("./settings/Policy").then((m) => ({ default: m.PrivacyPolicy })));
const Terms = lazy(() => import("./settings/Policy").then((m) => ({ default: m.Terms })));

interface Part {
  /** General has none: it's what Settings opens on */
  id?: SettingsSection;
  title: string;
  icon: LucideIcon;
  Body: ComponentType;
}

const Accounts = () => (
  <>
    <Group title="Connected accounts">
      <AccountSettings />
    </Group>
    <Group title="Discord">
      <DiscordSettings />
    </Group>
    <Group title="Scrobbling">
      <ScrobbleSettings />
    </Group>
  </>
);

const Sources = () => (
  <Group title="Where songs come from">
    <SourceSettings />
  </Group>
);

const Mini = () => (
  <Group title="The small player that floats over other windows">
    <MiniPlayerSettings />
  </Group>
);

const Shortcuts = () => (
  <>
    <ShortcutSettings />
    <GlobalShortcutSettings />
  </>
);

const SETTINGS: Part[] = [
  { title: "General", icon: SlidersHorizontal, Body: GeneralSettings },
  { id: "accounts", title: "Accounts", icon: Link2, Body: Accounts },
  { id: "appearance", title: "Appearance", icon: Palette, Body: AppearanceSettings },
  { id: "sources", title: "Songs and quality", icon: Disc3, Body: Sources },
  { id: "sound", title: "Sound", icon: AudioLines, Body: SoundSettings },
  { id: "playback", title: "Playback", icon: ListMusic, Body: PlaybackSettings },
  { id: "lyrics", title: "Lyrics", icon: MicVocal, Body: LyricsSettings },
  { id: "mini", title: "Mini player", icon: PictureInPicture2, Body: Mini },
  { id: "notifications", title: "Notifications", icon: Bell, Body: NotificationSettings },
  { id: "shortcuts", title: "Keyboard shortcuts", icon: Keyboard, Body: Shortcuts },
];

const INFORMATION: Part[] = [
  { id: "feedback", title: "Feedback", icon: MessageSquareText, Body: Feedback },
  { id: "privacy", title: "Privacy Policy", icon: ShieldCheck, Body: PrivacyPolicy },
  { id: "terms", title: "Terms and Conditions", icon: FileText, Body: Terms },
  { id: "about", title: "About us", icon: Info, Body: AboutUs },
  { id: "contact", title: "Contact us", icon: Mail, Body: ContactUs },
];

function List({ parts, at }: { parts: Part[]; at: Part }) {
  const updateReady = useUpdates((s) => s.state === "ready");
  return (
    <ul className="flex flex-wrap gap-1 @3xl:block @3xl:space-y-0.5">
      {parts.map((part) => {
        const here = part === at;
        const Icon = part.icon;
        return (
          <li key={part.title}>
            <button
              onClick={() => navigate(part.id ? { name: "settings", section: part.id } : { name: "settings" })}
              aria-current={here ? "page" : undefined}
              className={cn(
                "relative flex h-9 w-full items-center @3xl:h-(--row) gap-2.5 whitespace-nowrap rounded-full pl-3 pr-4 text-left text-[13.5px] font-semibold transition-colors",
                here ? "text-ink" : "text-ink-2 hover:bg-ink/[0.06] hover:text-ink",
              )}
            >
              {here && <motion.span layoutId="settings-part" transition={{ type: "spring", stiffness: 480, damping: 40 }} className="fill-group absolute inset-0 rounded-full" />}
              <Icon className={cn("relative size-[17px] shrink-0 transition-colors duration-300", here && "text-accent-ink")} strokeWidth={2.1} />
              <span className="relative">{part.title}</span>
              {!part.id && updateReady && <span title="An update is ready" className="relative ml-auto size-2 rounded-full bg-accent" />}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** the list's rows draw closer together in a low window, so the whole list is in sight down to about 750 pixels: 15 rows, and
 *  what's above, between and below them */
const ROW = "clamp(30px, calc((100vh - var(--dock) - 210px) / 15), 36px)";

export function SettingsPage({ section }: { section?: SettingsSection }) {
  const at = [...SETTINGS, ...INFORMATION].find((p) => p.id === section) ?? SETTINGS[0];
  const list = useRef<HTMLElement>(null);
  // where the list scrolls on its own, the part that's open is in sight in it
  useEffect(() => {
    const nav = list.current;
    const row = nav?.querySelector<HTMLElement>('[aria-current="page"]')?.getBoundingClientRect();
    if (!nav || !row) return;
    const box = nav.getBoundingClientRect();
    if (row.top < box.top) nav.scrollTop -= box.top - row.top + 8;
    else if (row.bottom > box.bottom) nav.scrollTop += row.bottom - box.bottom + 8;
  }, [at]);
  return (
    <div className="@container px-9 pb-10 pt-[84px]">
      <PageTitle title="Settings" />
      <div className="mt-6 gap-10 @3xl:grid @3xl:grid-cols-[218px_minmax(0,1fr)]">
        <nav
          ref={list}
          aria-label="Parts of Settings"
          style={{ "--row": ROW } as CSSProperties}
          // it stays while the part beside it scrolls; in a low window it scrolls on its own
          className="-ml-3 @3xl:sticky @3xl:top-[76px] @3xl:max-h-[calc(100vh-var(--dock)-158px)] @3xl:self-start @3xl:overflow-y-auto @3xl:[scrollbar-width:none]"
        >
          <List parts={SETTINGS} at={at} />
          <div className="mx-3 my-2.5 border-t border-line" />
          <List parts={INFORMATION} at={at} />
        </nav>
        <motion.section
          key={at.title}
          aria-labelledby="settings-heading"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ opacity: { duration: 0.2, ease: "easeOut" }, y: { type: "spring", stiffness: 300, damping: 34 } }}
          className="mt-8 max-w-[720px] @3xl:mt-0"
        >
          <h2 id="settings-heading" className="pl-5 font-display text-[24px] font-bold leading-9 tracking-[-0.035em]">
            {at.title}
          </h2>
          <div>
            <Suspense>
              <at.Body />
            </Suspense>
          </div>
        </motion.section>
      </div>
    </div>
  );
}
