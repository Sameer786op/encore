import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { ChevronRight } from "lucide-react";
import { isLive, type StreamQuality, type Track } from "@shared/types";
import { openSettings } from "@/nav/settings";
import { describeQuality, inKHz, isHiRes, shortQuality, useStreamQuality } from "@/player/quality";
import { getOutputRate, useCurrentTrack } from "@/player/store";
import { useSettings, type Settings } from "@/settings/store";
import { cn } from "@/lib/cn";
import { Segmented } from "./common";

// What the song that's playing really plays at, in kbps, beside its length. A press says what that means, where the song
// comes from, and what other sources give.

const WIDTH = 324;
const MARGIN = 8;

export const YOUTUBE_CHOICES: { value: Settings["youtubeQuality"]; label: string }[] = [
  { value: "best", label: "Best" },
  { value: "128", label: "128 kbps" },
];

/** why the song has the bitrate it has, by where it comes from */
function reason(track: Track, quality: StreamQuality, choice: Settings["youtubeQuality"]): string {
  if (track.source === "audius") return "This song is from Audius, where every song plays at 320 kbps.";
  if (isLive(track)) return "That's what this station broadcasts. Each station has its own, from 32 up to 320 kbps.";
  if (track.source === "local") {
    if (isHiRes(quality)) return "Your own file, played as it is. It's hi-res: finer than a CD, with nothing left out.";
    return quality.lossless ? "Your own file, played as it is. It's lossless, so nothing was left out to make it smaller." : "Your own file, played as it is.";
  }
  if (quality.premium) return "This song is from YouTube Music. With your Premium account that's the most it sends; it has nothing lossless.";
  if (choice === "128") return "This song is from YouTube Music, kept at about 128 kbps as you chose.";
  return "This song is from YouTube Music. Without Premium it sends 130 to 160 kbps, and it has nothing lossless.";
}

function Panel({ anchor, track, quality, onClose }: { anchor: HTMLElement; track: Track; quality: StreamQuality; onClose: () => void }) {
  const choice = useSettings((s) => s.youtubeQuality);
  const update = useSettings((s) => s.update);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: 0, bottom: 0 });
  const fine = !!quality.lossless;
  const out = getOutputRate();

  useLayoutEffect(() => {
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      const left = Math.min(window.innerWidth - WIDTH - MARGIN, Math.max(MARGIN, rect.left + rect.width / 2 - WIDTH / 2));
      setPos({ left, bottom: window.innerHeight - rect.top + 12 });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [anchor]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!ref.current?.contains(target) && !anchor.contains(target)) onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
      anchor.focus();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [anchor, onClose]);

  return (
    <motion.div
      ref={ref}
      role="dialog"
      aria-label="Sound quality"
      initial={{ opacity: 0, scale: 0.92, y: 8 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96, y: 4, transition: { duration: 0.14, ease: [0.32, 0.72, 0, 1] } }}
      transition={{ type: "spring", stiffness: 560, damping: 38, mass: 0.7 }}
      style={{ left: pos.left, bottom: pos.bottom, width: WIDTH }}
      className="glass-menu fixed z-50 origin-bottom rounded-[20px] p-4"
    >
      <h2 className="font-display text-[26px] font-bold leading-none tracking-[-0.04em] tabular-nums">
        {fine ? shortQuality(quality) : quality.kbps}
        {!fine && <span className="ml-1.5 text-[15px] font-semibold tracking-[-0.01em] text-ink-2">kbps</span>}
      </h2>
      <p className="mt-1.5 text-[12.5px] font-semibold text-ink-2">{describeQuality(fine ? quality : { ...quality, kbps: 0 })}</p>
      <p className="mt-3 text-[13px] leading-snug text-ink">{reason(track, quality, choice)}</p>
      {fine && out > 0 && quality.sampleRate > out && (
        <div className="mt-3 rounded-[14px] bg-ink/7 p-3">
          <p className="text-[12.5px] leading-snug text-ink-2">
            Windows is set to play at {inKHz(out)}, so this song's {inKHz(quality.sampleRate)} is brought down to that. If your headphones or speakers can do more, pick it in Windows' sound settings, then open Vyse Music again.
          </p>
          <button onClick={() => void window.encore.app.openSoundSettings()} className="mt-2 text-[12.5px] font-semibold text-accent-ink hover:underline">
            Open sound settings
          </button>
        </div>
      )}
      {track.source === "youtube" && (
        <div className="mt-3.5">
          <Segmented label="YouTube Music quality" value={choice} options={YOUTUBE_CHOICES} onChange={(youtubeQuality) => update({ youtubeQuality })} />
          <p className="mt-2 text-[12px] leading-snug text-ink-3">For the songs after this one. 128 kbps uses less data.</p>
        </div>
      )}
      <button
        onClick={() => {
          onClose();
          openSettings("sources");
        }}
        className="mt-3 flex w-full items-center justify-between border-t border-white/[0.08] pt-3 text-[12.5px] font-semibold text-accent-ink hover:brightness-110"
      >
        What each source plays at
        <ChevronRight className="size-4" />
      </button>
    </motion.div>
  );
}

export function Bitrate({ className }: { className?: string }) {
  const track = useCurrentTrack();
  const quality = useStreamQuality(track);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const known = !!track && !!quality && quality.kbps > 0;
  useEffect(() => {
    if (!known) setOpen(false);
  }, [known]);
  if (!track) return null;
  return (
    // its place is kept while it isn't known yet, so the seek bar doesn't jump
    <span className={cn("h-7 w-[72px] shrink-0", className)}>
      {known && (
        <button
          ref={setAnchor}
          onClick={() => setOpen((v) => !v)}
          aria-label={`Sound quality: ${quality.lossless ? describeQuality(quality) : `${quality.kbps} kbps`}`}
          aria-haspopup="dialog"
          aria-expanded={open}
          title={describeQuality(quality)}
          className={cn("pressable flex h-7 w-full items-center justify-center rounded-full text-[12px] font-semibold tabular-nums transition-colors", open ? "bg-ink/14 text-ink" : "bg-ink/7 text-ink-2 hover:bg-ink/12 hover:text-ink")}
        >
          {quality.lossless ? shortQuality(quality) : `${quality.kbps} kbps`}
        </button>
      )}
      {createPortal(<AnimatePresence>{open && anchor && known && <Panel anchor={anchor} track={track} quality={quality} onClose={close} />}</AnimatePresence>, document.body)}
    </span>
  );
}
