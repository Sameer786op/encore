import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, ExternalLink, Play, X } from "lucide-react";
import type { Track } from "@shared/types";
import { useAccount } from "@/accounts/store";
import { cn } from "@/lib/cn";
import { usePlayer } from "@/player/store";
import { Artwork } from "./Artwork";
import { QrDrops } from "./QrDrops";

// Connecting YouTube Music the way a TV does it: a QR code to point your phone at. Your phone opens Google's page
// with the code already in it, you pick your account, and that's it. It comes up by itself when YouTube stops a song
// after its start. With YouTube Premium, songs then play through the account; without it YouTube turned the account
// away too when tried (December 2026: "The page needs to be reloaded"), so it says so, and offers another try first.

const QR = 256;
/** how long "You're connected" stands there */
const DONE_MS = 1700;
const pill = "pressable inline-flex h-11 items-center justify-center gap-2 rounded-full px-5 text-[14px] font-bold";

export function ConnectYouTube({ song, official, onNotNow, close }: { song?: Track; official?: boolean; onNotNow?: () => void; close: () => void }) {
  const account = useAccount("youtube");
  const [step, setStep] = useState<"waiting" | "done" | "failed">("waiting");
  const [tries, setTries] = useState(0);
  const finished = useRef(false);
  const card = useRef<HTMLDivElement>(null);
  // the card keeps its height when there's less to say at the end
  const height = useRef(0);
  const link = account?.state === "connecting" ? account.signIn : undefined;
  const firstName = account?.name?.trim().split(/\s+/)[0];

  useEffect(() => {
    let here = true;
    setStep("waiting");
    // a moment later, so a card that's closed straight away hasn't asked Google for anything
    const timer = setTimeout(() => {
      void window.encore.accounts.connect("youtube").then((connected) => {
        if (!here) return;
        finished.current = connected;
        height.current = card.current?.offsetHeight ?? 0;
        setStep(connected ? "done" : "failed");
      });
    }, 30);
    return () => {
      here = false;
      clearTimeout(timer);
      if (!finished.current) void window.encore.accounts.cancelConnect("youtube");
    };
  }, [tries]);
  useEffect(() => {
    if (step !== "done") return;
    const timer = setTimeout(close, DONE_MS);
    return () => clearTimeout(timer);
  }, [step, close]);

  const notNow = () => {
    if (step !== "done") onNotNow?.();
    close();
  };
  const playAgain = () => {
    notNow();
    if (usePlayer.getState().status !== "playing") usePlayer.getState().togglePlay();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && notNow();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const title = step === "done" ? (firstName ? `You're connected, ${firstName}.` : "You're connected.") : official ? "This one plays on YouTube" : song ? "YouTube stopped this song" : "Connect YouTube Music";
  return (
    <motion.div
      className="beside-tile fixed inset-0 z-40 grid place-items-center bg-black/55 moss:bg-black/25"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.25, ease: [0.32, 0.72, 0, 1] }}
      onPointerDown={(e) => e.target === e.currentTarget && notNow()}
    >
      <motion.div
        ref={card}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="glass-menu flex w-[760px] max-w-[calc(100vw-40px)] items-stretch gap-8 rounded-[36px] p-5 pl-9"
        style={{ minHeight: step === "done" ? height.current : undefined }}
        initial={{ opacity: 0, scale: 0.92, y: 24 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.16, ease: [0.32, 0.72, 0, 1] } }}
        transition={{ type: "spring", stiffness: 380, damping: 30, mass: 0.9 }}
      >
        <div className={cn("flex min-w-0 flex-1 flex-col py-4", step === "done" && "justify-center")} aria-live="polite">
          {song && (
            <div className="mb-5 flex items-center gap-3">
              <Artwork src={song.artwork} className="size-11 shrink-0 rounded-[11px] shadow-[0_0_0_1px_var(--ring)]" />
              <p className="min-w-0 flex-1 truncate text-[14px] font-semibold text-ink-2">{song.title}</p>
              {step !== "done" && (
                <button onClick={notNow} aria-label="Not now" title="Not now" className="pressable grid size-9 shrink-0 place-items-center rounded-full text-ink-2 hover:bg-white/10 hover:text-ink">
                  <X className="size-4" />
                </button>
              )}
            </div>
          )}
          <h2 className="font-display text-[27px] font-bold leading-[1.12] tracking-[-0.04em]">{title}</h2>
          {step === "done" ? (
            <p className="mt-3 text-[15px] leading-relaxed text-ink-2">{song && !official ? "Trying the song again. Your playlists are on their way." : official ? "With Premium, songs play the usual way from the next one on. Your playlists are on their way." : "Your playlists are on their way."}</p>
          ) : (
            <>
              <p className="mt-3 text-[15px] leading-relaxed text-ink-2">
                {official
                  ? "YouTube doesn't always let other apps play whole songs for free. When it says no, the song plays in YouTube's own player instead. It's still free, but it can show ads, it plays only while it's on screen, and the equalizer and Spatial Audio can't reach it. It's often back to normal the next time you open Vyse Music. With YouTube Premium, songs play the usual way: scan the code to connect."
                  : song
                  ? "It often does that to listeners without YouTube Premium. Trying again can be enough. If you have Premium, point your phone's camera at the code, press Continue and pick that account."
                  : "Your playlists come over, and with YouTube Premium songs play through your account. Point your phone's camera at the code, press Continue and pick your account. There's nothing to type."}
              </p>
              {step === "failed" && <p className="mt-3 text-[14px] font-semibold text-bad">{account?.error ?? "Google didn't let it through. Try again."}</p>}
              <div className="mt-auto flex flex-wrap gap-2.5 pt-6">
                {step === "failed" ? (
                  <button onClick={() => setTries((n) => n + 1)} className={cn(pill, "molten")}>
                    Get a new code
                  </button>
                ) : (
                  <>
                    {song && !official && (
                      <button onClick={playAgain} className={cn(pill, "molten")}>
                        <Play className="size-3.5" fill="currentColor" strokeWidth={0} />
                        Try the song again
                      </button>
                    )}
                    <button onClick={() => void window.encore.accounts.reopenSignIn("youtube")} disabled={!link} title="Sign in on this computer instead of your phone" className={cn(pill, song && !official ? "glass-control font-semibold hover:brightness-125" : "molten", "disabled:opacity-40")}>
                      <ExternalLink className="size-4" />
                      Use this computer
                    </button>
                  </>
                )}
                {!song && (
                  <button onClick={notNow} className={cn(pill, "glass-control font-semibold hover:brightness-125")}>
                    Not now
                  </button>
                )}
              </div>
              <p className="mt-4 min-h-[36px] text-[12.5px] leading-snug text-ink-3">
                {link && (
                  <>
                    Google calls it "YouTube on TV" and shows the code <span aria-label="Sign-in code" className="select-all font-semibold text-ink-2">{link.code}</span>. That's this one.
                  </>
                )}
              </p>
            </>
          )}
        </div>
        {/* white whatever the theme, so a camera can read it */}
        <div className="relative grid shrink-0 place-items-center self-center rounded-[26px] bg-[#ffffff]" style={{ width: QR + 16, height: QR + 16 }}>
          <AnimatePresence>
            {!link && step === "waiting" && <motion.span key="getting" exit={{ opacity: 0 }} className="skeleton absolute inset-5 rounded-[18px] !bg-black/10" />}
            {step === "done" && (
              <motion.span key="done" initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 300, damping: 16, delay: 0.42 }} className="molten absolute grid size-[132px] place-items-center rounded-full">
                <Check className="size-[64px]" strokeWidth={3} />
              </motion.span>
            )}
          </AnimatePresence>
          <QrDrops text={link?.url ?? null} size={QR} gone={step === "done"} className={step === "failed" ? "opacity-10" : undefined} />
        </div>
      </motion.div>
    </motion.div>
  );
}
