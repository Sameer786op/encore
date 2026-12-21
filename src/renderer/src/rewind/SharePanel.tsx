import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import { Check, Copy, Download, LoaderCircle, RefreshCw, Smartphone, X } from "lucide-react";
import type { PhoneShare, Rewind } from "@shared/types";
import { qrModules } from "@shared/qr";
import { cn } from "@/lib/cn";
import { friendlyError } from "@/lib/errors";
import { toast } from "@/ui/toast";
import { monthName } from "./store";

// Sharing the picture: Instagram doesn't let apps post for personal accounts, so the phone does the posting.
// A QR code hands the picture to the phone over the home Wi-Fi (only while this is open); Copy and Save
// are there for everything else.

const OUT = [0.16, 1, 0.3, 1] as const;

/** the QR code as an SVG, dark modules on white with the standard's quiet border */
function QrCode({ text, size }: { text: string; size: number }) {
  const path = useMemo(() => {
    const grid = qrModules(text);
    let d = "";
    grid.forEach((row, y) => row.forEach((dark, x) => dark && (d += `M${x + 4} ${y + 4}h1v1h-1z`)));
    return { d, n: grid.length + 8 };
  }, [text]);
  return (
    <svg viewBox={`0 0 ${path.n} ${path.n}`} width={size} height={size} shapeRendering="crispEdges" role="img" aria-label="QR code for your phone" data-qr={text}>
      <rect width={path.n} height={path.n} fill="#fff" />
      <path d={path.d} fill="#0d0806" />
    </svg>
  );
}

type Phone = { state: "starting" } | { state: "ready"; share: PhoneShare; opened: boolean } | { state: "expired" } | { state: "failed"; message: string };

export function SharePanel({ data, png, url, onClose }: { data: Rewind; png: Uint8Array; url: string; onClose: () => void }) {
  const [phone, setPhone] = useState<Phone>({ state: "starting" });
  const [attempt, setAttempt] = useState(0);
  const [copied, setCopied] = useState(false);
  const name = data.month ? `My ${monthName(data.year, data.month)} ${data.year} on Vyse Music` : `My ${data.year} Wrap on Vyse Music`;

  // offer the picture to the phone while this is open
  useEffect(() => {
    let alive = true;
    setPhone({ state: "starting" });
    window.encore.share.toPhone(png, name).then(
      (share) => alive && setPhone({ state: "ready", share, opened: false }),
      (err) => alive && setPhone({ state: "failed", message: friendlyError(err, "Couldn't offer it to your phone") }),
    );
    const stopOpened = window.encore.share.onPhoneOpened(() => setPhone((p) => (p.state === "ready" ? { ...p, opened: true } : p)));
    return () => {
      alive = false;
      stopOpened();
      void window.encore.share.stopPhone();
    };
  }, [png, name, attempt]);

  // the code stops working after a while
  useEffect(() => {
    if (phone.state !== "ready") return;
    const timer = setTimeout(() => setPhone({ state: "expired" }), Math.max(0, phone.share.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [phone]);

  // Esc closes this, not the story behind it (the story leaves keys alone while this is open)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const copy = async () => {
    try {
      await window.encore.share.copyImage(png);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch (err) {
      toast(friendlyError(err, "Couldn't copy the picture"), { kind: "error" });
    }
  };
  const save = async () => {
    try {
      const path = await window.encore.share.saveImage(png, name.replace(/ on Vyse Music$/, ""));
      if (path) toast("Saved the picture", { action: { label: "Show in folder", run: () => void window.encore.share.showSaved() } });
    } catch (err) {
      toast(friendlyError(err, "Couldn't save the picture"), { kind: "error" });
    }
  };

  return (
    <motion.div
      data-share-panel=""
      role="dialog"
      aria-modal
      aria-label="Share the picture"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.25 } }}
      className="absolute inset-0 z-10 grid place-items-center bg-black/55 backdrop-blur-xl"
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <motion.div
        initial={{ opacity: 0, y: 30, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 16, scale: 0.98 }}
        transition={{ duration: 0.6, ease: OUT }}
        className="relative flex max-h-[92vh] items-center gap-10 rounded-[34px] bg-[#120b08]/90 p-8 pr-10 shadow-[0_60px_140px_-40px_rgb(0_0_0/0.95),0_0_0_1px_rgb(255_255_255/0.1)]"
      >
        <button onClick={onClose} aria-label="Close" title="Close (Esc)" className="pressable absolute right-4 top-4 grid size-9 place-items-center rounded-full text-snow/70 hover:bg-snow/10 hover:text-snow">
          <X className="size-5" />
        </button>

        <img src={url} alt="The picture to share" draggable={false} className="h-[min(68vh,640px)] w-auto rounded-[22px] shadow-[0_30px_80px_-30px_rgb(0_0_0/0.9),0_0_0_1px_rgb(255_255_255/0.1)]" />

        <div className="w-[360px]">
          <div className="text-[12px] font-bold uppercase tracking-[0.24em] text-snow/55">Share</div>
          <h2 className="mt-2 font-display text-[30px] font-bold leading-[1.05] tracking-[-0.04em]">Post it to your Instagram story</h2>

          <div className="mt-6 flex items-center gap-5">
            <div className="grid size-[176px] shrink-0 place-items-center overflow-hidden rounded-[20px] bg-white p-1 shadow-[0_18px_40px_-18px_rgb(0_0_0/0.8)]">
              {phone.state === "ready" ? (
                <QrCode text={phone.share.url} size={168} />
              ) : phone.state === "starting" ? (
                <LoaderCircle className="size-7 animate-spin text-black/40" />
              ) : (
                <Smartphone className="size-9 text-black/30" />
              )}
            </div>
            <div className="min-w-0 text-[14px] font-semibold leading-snug">
              {phone.state === "ready" && !phone.opened && (
                <>
                  <div className="flex items-center gap-2 text-snow">
                    <span className="relative flex size-2.5">
                      <span className="absolute inline-flex size-full animate-ping rounded-full bg-[var(--ramp-2)] opacity-70" />
                      <span className="relative inline-flex size-2.5 rounded-full bg-[var(--ramp-2)]" />
                    </span>
                    Scan with your phone's camera
                  </div>
                  <p className="mt-2 text-snow/60">Your phone needs to be on the same Wi-Fi as this computer.</p>
                </>
              )}
              {phone.state === "ready" && phone.opened && (
                <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="text-snow">
                  <div className="flex items-center gap-2">
                    <span className="grid size-6 place-items-center rounded-full bg-[var(--ramp-3)] text-black">
                      <Check className="size-4" strokeWidth={3} />
                    </span>
                    Open on your phone
                  </div>
                  <p className="mt-2 text-snow/60">Press and hold the picture there, then Save to Photos.</p>
                </motion.div>
              )}
              {phone.state === "starting" && <p className="text-snow/60">Getting the code ready…</p>}
              {(phone.state === "expired" || phone.state === "failed") && (
                <>
                  <p className="text-snow/75">{phone.state === "expired" ? "That code has run out." : phone.message}</p>
                  <button onClick={() => setAttempt((a) => a + 1)} className="pressable mt-3 inline-flex items-center gap-1.5 rounded-full bg-snow/10 px-3.5 py-1.5 text-[13px] font-semibold text-snow hover:bg-snow/15">
                    <RefreshCw className="size-3.5" /> Try again
                  </button>
                </>
              )}
            </div>
          </div>

          <ol className="mt-6 space-y-1.5 text-[13.5px] font-semibold text-snow/70">
            {["Scan the code with your phone's camera.", "Press and hold the picture, then Save to Photos.", "In Instagram, add it to your story."].map((step, i) => (
              <li key={step} className="flex gap-2.5">
                <span className={cn("grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-bold", "bg-snow/10 text-snow/80")}>{i + 1}</span>
                {step}
              </li>
            ))}
          </ol>

          <div className="mt-6 flex gap-2.5">
            <button onClick={() => void copy()} className="pressable inline-flex items-center gap-2 rounded-full bg-snow px-4 py-2.5 text-[13.5px] font-semibold text-black hover:bg-snow/90">
              {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
              {copied ? "Copied" : "Copy picture"}
            </button>
            <button
              onClick={() => void save()}
              className="pressable inline-flex items-center gap-2 rounded-full bg-snow/[0.1] px-4 py-2.5 text-[13.5px] font-semibold text-snow shadow-[inset_0_0_0_1px_rgb(255_255_255/0.12)] hover:bg-snow/[0.16]"
            >
              <Download className="size-4" /> Save picture
            </button>
          </div>
          <p className="mt-5 text-[12px] font-medium leading-relaxed text-snow/45">
            Instagram only lets business accounts post from other apps, so your phone does the posting. The picture goes straight from this computer to your phone, and nowhere else. Windows may ask once to let Vyse Music use
            your home network.
          </p>
        </div>
      </motion.div>
    </motion.div>
  );
}
