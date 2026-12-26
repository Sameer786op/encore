import { useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ExternalLink } from "lucide-react";
import { GoogleMark } from "@/components/GoogleMark";
import { Logo } from "@/components/Logo";
import { useAtSea } from "@/sea/store";
import { PANE } from "@/visuals/liquid/LiquidLayer";
import { goIn, NAME, useDoor } from "./door";
import { useProfile } from "./profile";

// The welcome screen. The app's name stands in giant letters on the empty lake of lava, and under it is one choice: sign in
// with Google, or skip. While Google's page is open rings run out over the lava; once they're in, the letters sink
// and their own name comes up, and then the lake fills with music.

const SPRING = { type: "spring", stiffness: 300, damping: 30 } as const;
/** how long their name stands there before the music comes up */
const HELLO_MS = 2600;

const pill = "pressable inline-flex h-[54px] items-center justify-center gap-3 rounded-full px-7 text-[16px] font-bold";

function Step({ children }: { children: ReactNode }) {
  return (
    <motion.div className="flex flex-col items-center" initial={{ opacity: 0, y: 26 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -14, transition: { duration: 0.16 } }} transition={SPRING}>
      {children}
    </motion.div>
  );
}

const Title = ({ children }: { children: ReactNode }) => <h1 className="font-display text-[clamp(30px,3.1vw,44px)] font-bold leading-[1.1] tracking-[-0.045em]">{children}</h1>;
const Words = ({ children }: { children: ReactNode }) => <p className="mt-3 max-w-[540px] text-[16px] font-medium leading-relaxed text-ink-2">{children}</p>;

export function FirstOpen() {
  const { profile, error } = useProfile();
  const atSea = useAtSea();
  const [step, setStep] = useState<"start" | "waiting" | "in">("start");
  const name = profile?.firstName;

  const signIn = async () => {
    setStep("waiting");
    useDoor.setState({ waiting: true });
    const signedIn = await window.encore.profile.signIn().catch(() => false);
    useDoor.setState({ waiting: false });
    setStep(signedIn ? "in" : "start");
  };

  useEffect(() => {
    if (step !== "in") return;
    useDoor.setState({ says: name || NAME });
    const timer = setTimeout(goIn, HELLO_MS);
    return () => clearTimeout(timer);
  }, [step, name]);

  // the player's shortcuts have nothing to work on yet; Tab, Enter and Space still do what they do
  useEffect(() => {
    // (once they go in, the keys work at once, while this is still fading)
    const onKey = (e: KeyboardEvent) => void (useDoor.getState().door === "open" && e.stopImmediatePropagation());
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  return (
    <motion.main className="absolute inset-0 z-50" exit={{ opacity: 0, transition: { duration: 0.35 } }}>
      <div className="drag absolute inset-x-0 top-0 h-[56px]" />
      {/* the lake darkens under the words, and glows on either side of them */}
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(46%_58%_at_50%_100%,var(--color-bg)_30%,transparent)] opacity-85" />
      {!atSea && (
        <div className="absolute inset-x-0 top-[max(56px,11vh)] flex flex-col items-center gap-[2vh]">
          <Logo className="size-[min(112px,14vh)]" />
          <span className="font-display text-[min(76px,9vh)] font-bold leading-none tracking-[-0.06em]">vyse</span>
        </div>
      )}
      <div className="absolute inset-x-6 bottom-[max(28px,6vh)] text-center" aria-live="polite">
        <AnimatePresence mode="wait" initial={false}>
          {step === "start" && (
            <Step key="start">
              <Title>Make it yours.</Title>
              <Words>Sign in to put your name and picture on Vyse Music.</Words>
              <div className="mt-7 flex flex-wrap justify-center gap-3">
                {/* the logo pours into this button as the window opens */}
                <button {...{ [PANE]: "player" }} onClick={() => void signIn()} className={`${pill} bg-snow text-[#1f1f1f] shadow-[0_18px_44px_-16px_rgb(0_0_0/0.7)] hover:brightness-95`}>
                  <GoogleMark className="size-[21px]" />
                  Continue with Google
                </button>
                <button onClick={goIn} className={`${pill} glass-control font-semibold text-ink hover:brightness-125`}>
                  Skip
                </button>
              </div>
              {error ? (
                <p className="mt-5 text-[14px] font-semibold text-bad">{error}</p>
              ) : (
                <p className="mt-5 text-[13px] text-ink-3">You sign in on Google's own page. Your name, email and picture stay on this computer.</p>
              )}
            </Step>
          )}
          {step === "waiting" && (
            <Step key="waiting">
              <Title>Finish in your browser.</Title>
              <Words>Pick your account on Google's page, and you're in.</Words>
              <div className="mt-7 flex flex-wrap justify-center gap-3">
                <button onClick={() => void window.encore.profile.reopen()} className={`${pill} glass-control font-semibold text-ink hover:brightness-125`}>
                  <ExternalLink className="size-[18px]" />
                  Open the page again
                </button>
                <button onClick={() => void window.encore.profile.cancel()} className={`${pill} glass-control font-semibold text-ink hover:brightness-125`}>
                  Cancel
                </button>
              </div>
            </Step>
          )}
          {step === "in" && (
            <Step key="in">
              <Title>{name ? `You're in, ${name}.` : "You're in."}</Title>
              <Words>Let's find you some music.</Words>
            </Step>
          )}
        </AnimatePresence>
      </div>
    </motion.main>
  );
}
