import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { Volume, Volume1, Volume2, VolumeX } from "lucide-react";
import { describeQuality, useStreamQuality } from "@/player/quality";
import { useCurrentTrack, usePlayer } from "@/player/store";
import { useSettings, type Settings } from "@/settings/store";
import { cn } from "@/lib/cn";
import { PausedForPureSound } from "./PureSound";
import { SpaceControl } from "./SpaceSound";
import { Slider } from "./Slider";
import { Toggle } from "./common";

// Speed, key lock, reverb, spatial sound and Pure sound, from a button in the player bar. The presets
// are the popular edits people make of songs: slowed + reverb, sped up and
// nightcore.

type Sound = Settings["sound"];

export const SOUND_PRESETS: { id: string; name: string; speed: number; reverb: number }[] = [
  { id: "normal", name: "Normal", speed: 1, reverb: 0 },
  { id: "slowed", name: "Slowed + reverb", speed: 0.8, reverb: 0.4 },
  { id: "spedup", name: "Sped up", speed: 1.25, reverb: 0 },
  { id: "nightcore", name: "Nightcore", speed: 1.35, reverb: 0 },
];

const MIN_SPEED = 0.5;
const MAX_SPEED = 2;
const SPEED_STEP = 0.05;
const WIDTH = 312;
const MARGIN = 8;

export const formatSpeed = (speed: number) => `${Number(speed.toFixed(2))}×`;

export const isNormalSound = (sound: Sound) => sound.speed === 1 && sound.reverb === 0;

function presetOf(sound: Sound): string | null {
  return SOUND_PRESETS.find((p) => Math.abs(p.speed - sound.speed) < 0.001 && Math.abs(p.reverb - sound.reverb) < 0.001)?.id ?? null;
}

function Row({ label, value, children }: { label: string; value: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between text-[12.5px]">
        <span className="font-medium text-ink">{label}</span>
        <span className="tabular-nums text-ink-2">{value}</span>
      </div>
      {children}
    </div>
  );
}

/** what the song that's playing streams at */
function QualityLine() {
  const quality = useStreamQuality(useCurrentTrack());
  if (!quality) return null;
  return (
    <div className="flex items-baseline justify-between gap-3 border-t border-white/[0.08] pt-3 text-[12.5px]">
      <span className="font-medium text-ink">Quality</span>
      <span className="truncate tabular-nums text-ink-2" title={quality === "local" ? undefined : "The best YouTube Music offers without Premium"}>
        {quality === "local" ? "Your file, as it is" : describeQuality(quality)}
      </span>
    </div>
  );
}

/** the volume, for where the panel stands in for the player bar's slider */
function VolumeRow() {
  const volume = usePlayer((s) => s.volume);
  const muted = usePlayer((s) => s.muted);
  const { setVolume, toggleMute } = usePlayer.getState();
  const shown = muted ? 0 : volume;
  const Icon = shown === 0 ? VolumeX : shown < 0.34 ? Volume : shown < 0.67 ? Volume1 : Volume2;
  return (
    <div className="flex items-center gap-2 border-b border-white/[0.08] pb-3">
      <button onClick={toggleMute} aria-label={muted ? "Unmute" : "Mute"} className="pressable -ml-1 grid size-8 shrink-0 place-items-center rounded-full text-ink-2 hover:bg-white/[0.08] hover:text-ink">
        <Icon className="size-[17px]" />
      </button>
      <Slider value={shown * 100} max={100} label="Volume" onChange={(v) => setVolume(v / 100)} step={5} formatValue={(v) => `${Math.round(v)}%`} className="flex-1" />
      <span className="w-9 shrink-0 text-right text-[12px] tabular-nums text-ink-2">{Math.round(shown * 100)}%</span>
    </div>
  );
}

function Panel({ anchor, onClose, volume }: { anchor: HTMLElement; onClose: () => void; volume: boolean }) {
  const sound = useSettings((s) => s.sound);
  const space = useSettings((s) => s.space);
  const pure = useSettings((s) => s.pureSound);
  const update = useSettings((s) => s.update);
  const ref = useRef<HTMLDivElement>(null);
  // under a button near the top of the window (the top bar's), above one near the bottom (the player's)
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number }>({ left: 0, bottom: 0 });
  const set = (patch: Partial<Sound>) => update({ sound: { ...useSettings.getState().sound, ...patch } });
  const preset = presetOf(sound);

  // sit just beside the button, inside the window
  useLayoutEffect(() => {
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      const left = Math.min(window.innerWidth - WIDTH - MARGIN, Math.max(MARGIN, rect.left + rect.width / 2 - WIDTH / 2));
      setPos(rect.top < window.innerHeight / 2 ? { left, top: rect.bottom + 12 } : { left, bottom: window.innerHeight - rect.top + 12 });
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
      aria-label="Speed and sound"
      initial={{ opacity: 0, scale: 0.92, y: pos.top !== undefined ? -8 : 8, filter: "blur(3px)" }}
      animate={{ opacity: 1, scale: 1, y: 0, filter: "blur(0px)" }}
      exit={{ opacity: 0, scale: 0.96, y: 4, transition: { duration: 0.14, ease: [0.32, 0.72, 0, 1] } }}
      transition={{ type: "spring", stiffness: 560, damping: 38, mass: 0.7, filter: { duration: 0.18, ease: "easeOut" } }}
      style={{ left: pos.left, top: pos.top, bottom: pos.bottom, width: WIDTH }}
      className={cn("glass-menu fixed z-50 space-y-4 rounded-[20px] p-4", pos.top !== undefined ? "origin-top" : "origin-bottom")}
    >
      <div className="flex items-center justify-between">
        <h2 className="text-[14px] font-semibold text-ink">Speed &amp; sound</h2>
        <button
          onClick={() => update({ sound: { ...useSettings.getState().sound, speed: 1, reverb: 0 }, space: { ...space, mode: "off" } })}
          disabled={isNormalSound(sound) && space.mode === "off"}
          className="rounded-full px-2 py-0.5 text-[12.5px] font-medium text-accent-ink transition-opacity hover:bg-white/[0.06] disabled:opacity-0"
        >
          Reset
        </button>
      </div>

      {volume && <VolumeRow />}

      {pure && <PausedForPureSound what="Speed and reverb" compact />}

      <div inert={pure} className={cn("space-y-4 transition-opacity duration-300", pure && "opacity-40")}>
        <div role="radiogroup" aria-label="Presets" className="grid grid-cols-2 gap-1.5">
          {SOUND_PRESETS.map((p) => {
            const on = preset === p.id;
            return (
              <button
                key={p.id}
                role="radio"
                aria-checked={on}
                // these edits all move the key with the speed; that's what gives them their sound
                onClick={() => set(p.id === "normal" ? { speed: 1, reverb: 0 } : { speed: p.speed, reverb: p.reverb, keepPitch: false })}
                className={cn(
                  "flex flex-col items-start rounded-[12px] px-3 py-2 text-left transition-colors duration-200",
                  on ? "bg-accent text-on-accent" : "bg-white/[0.06] text-ink hover:bg-white/[0.1]",
                )}
              >
                <span className="text-[12.5px] font-semibold leading-tight">{p.name}</span>
                <span className={cn("text-[11px] tabular-nums", on ? "opacity-80" : "text-ink-3")}>{formatSpeed(p.speed)}</span>
              </button>
            );
          })}
        </div>

        <Row label="Speed" value={formatSpeed(sound.speed)}>
          <Slider
            value={sound.speed - MIN_SPEED}
            max={MAX_SPEED - MIN_SPEED}
            step={SPEED_STEP}
            label="Speed"
            formatValue={(v) => formatSpeed(v + MIN_SPEED)}
            onChange={(v) => set({ speed: Number((Math.round(v / SPEED_STEP) * SPEED_STEP + MIN_SPEED).toFixed(2)) })}
          />
        </Row>

        <Row label="Reverb" value={sound.reverb === 0 ? "Off" : `${Math.round(sound.reverb * 100)}%`}>
          <Slider
            value={sound.reverb * 100}
            max={100}
            step={5}
            label="Reverb"
            formatValue={(v) => `${Math.round(v)}%`}
            onChange={(v) => set({ reverb: Math.round(v) / 100 })}
          />
        </Row>

        <div className="flex items-center gap-3 border-t border-white/[0.08] pt-3">
          <div className="min-w-0 flex-1">
            <div className="text-[12.5px] font-medium text-ink">Key lock</div>
            <div className="text-[11.5px] leading-snug text-ink-3">{sound.keepPitch ? "The speed changes, the key stays the same" : "The key rises and falls with the speed, like a record"}</div>
          </div>
          <Toggle checked={sound.keepPitch} onChange={(keepPitch) => set({ keepPitch })} label="Key lock" />
        </div>
      </div>

      {/* spatial sound works with Pure sound too */}
      <SpaceControl space={space} onChange={(next) => update({ space: next })} />

      <div className="flex items-center gap-3 border-t border-white/[0.08] pt-3">
        <div className="min-w-0 flex-1">
          <div className="text-[12.5px] font-medium text-ink">Pure sound</div>
          <div className="text-[11.5px] leading-snug text-ink-3">{pure ? "Songs play exactly as they come" : "Skip the EQ, levelling, speed and reverb"}</div>
        </div>
        <Toggle checked={pure} onChange={(pureSound) => update({ pureSound })} label="Pure sound" />
      </div>

      <QualityLine />
    </motion.div>
  );
}

/** the speed and sound panel, opened from `anchor`; with `volume`, the volume too */
export function SoundPanel({ anchor, open, onClose, volume = false }: { anchor: HTMLElement | null; open: boolean; onClose: () => void; volume?: boolean }) {
  return createPortal(<AnimatePresence>{open && anchor && <Panel anchor={anchor} onClose={onClose} volume={volume} />}</AnimatePresence>, document.body);
}
