import { useCallback, useState } from "react";
import { SoundPanel } from "@/components/SoundPanel";
import { rampAt } from "@/ui/ramp";
import { Tile } from "./Tile";
import { useLiveLevels } from "./hooks";

// Live bass and vocal-range meters, read from the music as it plays. A click
// opens Speed & sound.

const SEGMENTS = 14;
/** how often the meters move; quick enough to feel live without a fade between readings */
const METER_FPS = 30;
/** unlit segments are dimmed by colour, never by opacity: switching opacity on and off makes Chromium rebuild
 *  the whole page's layers on every reading, which cost Home about a quarter of its frames */
const UNLIT = "color-mix(in srgb, var(--color-ink-3) 25%, transparent)";

function Meter({ label, hint, level }: { label: string; hint: string; level: number }) {
  const lit = Math.round(level * SEGMENTS);
  return (
    <div title={hint} className="flex min-w-0 flex-1 flex-col items-center gap-2">
      <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level * 100)} className="flex w-full min-h-0 flex-1 flex-col-reverse gap-[2.5px]">
        {Array.from({ length: SEGMENTS }, (_, i) => (
          <i key={i} className="min-h-0 w-full flex-1 rounded-[2px]" style={{ background: i < lit ? rampAt(1 - i / (SEGMENTS - 1)) : UNLIT }} />
        ))}
      </div>
      <span className="text-[11.5px] font-semibold text-ink-2">{label}</span>
    </div>
  );
}

export function SoundMeters({ index = 0 }: { index?: number }) {
  const levels = useLiveLevels(METER_FPS);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <Tile index={index} label="Sound" className="h-full transition-colors hover:brightness-110">
      <div className="flex h-full gap-2.5 p-4">
        <Meter label="Bass" hint="How loud the low end is right now, 30 to 250 Hz" level={levels.bass} />
        <Meter label="Vocals" hint="How loud the vocal range is right now, 300 Hz to 3.4 kHz" level={levels.vocals} />
      </div>
      <button ref={setAnchor} onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="dialog" aria-label="Open Speed & sound" title="Speed & sound" className="absolute inset-0 cursor-pointer" />
      <SoundPanel anchor={anchor} open={open} onClose={close} />
    </Tile>
  );
}
