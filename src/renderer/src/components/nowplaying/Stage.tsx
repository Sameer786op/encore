import { Fragment, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { isLive, type Track } from "@shared/types";
import { Artwork, SharpCover } from "@/components/Artwork";
import { useFinishRate, useLiveLevels } from "@/components/home/hooks";
import { Tile } from "@/components/home/Tile";
import { trackMenu } from "@/components/trackMenu";
import { navigate } from "@/nav/store";
import { codecName, useLoudness, useStreamQuality } from "@/player/quality";
import { usePlayer } from "@/player/store";
import { useSettings } from "@/settings/store";
import { useAsHeard } from "@/stations/store";
import { openMenu } from "@/ui/menu";
import { useView } from "@/ui/view";
import { artAt } from "@/lib/art";
import { cn } from "@/lib/cn";
import { COVER_SPOT } from "@/visuals/liquid/LiquidLayer";

// The left of the full-screen player: the cover, which grows out of the player bar's and shrinks back into it,
// the song's name, and (with Song details on) four readings about how it sounds and how you listen to it.

export const SONG_H = 104;
export const READINGS_H = 76;

/** where the player bar shows its cover, seen from the middle of a cover of `size` */
function fromBar(size: number, middle: { x: number; y: number }) {
  const spot = document.querySelector(`[${COVER_SPOT}]`)?.getBoundingClientRect();
  if (!spot) return { opacity: 0, scale: 0.9 };
  return { x: spot.x + spot.width / 2 - middle.x, y: spot.y + spot.height / 2 - middle.y, scale: spot.width / size, borderRadius: (14 * size) / spot.width };
}

/** for the smoke test: sound is reaching the analyser. Its own component, so the live reading re-renders only this */
export function EnergyProbe() {
  const { energy } = useLiveLevels(4);
  return <span hidden data-energy={energy.toFixed(3)} />;
}

export function StageCover({ track, size }: { track: Track; size: number }) {
  const status = usePlayer((s) => s.status);
  const still = useReducedMotion();
  // while paused the cover sits back a little, and comes forward when the music starts
  const forward = status === "playing" || status === "loading";
  const src = track.artwork ? artAt(track.artwork, 1000) : undefined;
  // its middle, worked out before it's on screen: the column is centred, and the name and readings are under it
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const middle = () => {
    const rect = box?.parentElement?.getBoundingClientRect();
    const at = box ? box.offsetTop + size / 2 : 0;
    return rect ? { x: rect.x + rect.width / 2, y: rect.y + at } : { x: 0, y: 0 };
  };
  return (
    <div ref={setBox} className="relative shrink-0" style={{ width: size, height: size }}>
      {box && (
        <motion.div
          initial={still ? { opacity: 0 } : fromBar(size, middle())}
          animate={{ opacity: 1, x: 0, y: 0, scale: 1, borderRadius: 22 }}
          exit={still ? { opacity: 0 } : { ...fromBar(size, middle()), transition: { type: "spring", stiffness: 330, damping: 34 } }}
          transition={{ type: "spring", stiffness: 240, damping: 27, mass: 0.9 }}
          onContextMenu={(e) => openMenu(e, trackMenu(track))}
          className="absolute inset-0 z-[2] overflow-hidden shadow-[0_40px_90px_-30px_rgb(0_0_0/calc(0.8*var(--shadow-k)))]"
        >
          <motion.div initial={false} animate={{ scale: forward ? 1 : 1.04, opacity: forward ? 1 : 0.78 }} transition={{ type: "spring", stiffness: 210, damping: 24 }} className="absolute inset-0">
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.div key={track.artwork ?? track.id} initial={{ opacity: 0, scale: 1.08 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={{ type: "spring", stiffness: 180, damping: 26 }} className="absolute inset-0">
                {/* the player bar's own copy first, which is here already, then the big one over it */}
                <Artwork src={track.artwork} alt={track.title} className="size-full" />
                {src !== track.artwork && <SharpCover src={src} />}
              </motion.div>
            </AnimatePresence>
          </motion.div>
          <span aria-hidden className="absolute inset-0 rounded-[inherit] shadow-[inset_0_0_0_1px_var(--ring)]" />
        </motion.div>
      )}
    </div>
  );
}

export function SongName({ track: playing }: { track: Track }) {
  const track = useAsHeard(playing) ?? playing;
  const openArtist = (id: string) => {
    useView.getState().closeFullscreen();
    navigate({ name: "artist", id });
  };
  const long = track.title.length > 26;
  return (
    <div className="tile flex flex-col justify-center overflow-hidden px-6" style={{ height: SONG_H }}>
      <h2 key={track.id} title={track.title} className={cn("lit -mt-[0.16em] truncate pb-[0.1em] pt-[0.16em] font-display font-bold leading-[1.12] tracking-[-0.04em]", long ? "text-[25px]" : "text-[32px]")}>
        {track.title}
      </h2>
      <div className="mt-1 truncate text-[15px] font-medium text-ink-2">
        {track.artists.map((artist, i) => (
          <Fragment key={i}>
            {i > 0 && ", "}
            {artist.id ? (
              <button onClick={() => openArtist(artist.id!)} className="transition-colors hover:text-ink hover:underline hover:underline-offset-2">
                {artist.name}
              </button>
            ) : (
              artist.name
            )}
          </Fragment>
        ))}
        {track.album?.title && track.album.title !== track.title && <span className="text-ink-3">, from {track.album.title}</span>}
      </div>
    </div>
  );
}

/** "+2.1" or "−4.0" */
export const signed = (db: number) => `${db > 0 ? "+" : db < 0 ? "−" : ""}${Math.abs(db).toFixed(1)}`;

/** `more` is said after the name where there's room for it */
function Reading({ value, unit, name, more, title }: { value: string; unit?: string; name: string; more?: string; title?: string }) {
  return (
    <Tile label={more ? `${name}, ${more}` : name} className="flex flex-1 flex-col justify-center px-3 @min-[520px]:px-4">
      <span title={title} className="truncate font-display text-[17px] font-semibold leading-tight tracking-[-0.03em] tabular-nums @min-[520px]:text-[20px]">
        {value}
        {unit && <small className="ml-1 text-[11.5px] font-medium tracking-normal text-ink-2 @min-[520px]:text-[12.5px]">{unit}</small>}
      </span>
      <span className="mt-0.5 truncate text-[12px] font-medium text-ink-2">
        {name}
        {more && <span className="hidden @min-[520px]:inline">, {more}</span>}
      </span>
    </Tile>
  );
}

/** the bass, read live as it plays: only this re-renders with it */
function LiveBass() {
  const { bass } = useLiveLevels(8);
  return <Reading value={`${Math.round(bass * 100)}`} unit="%" name="Bass" title="How loud the low end is, 30 to 250 Hz" />;
}

export function Readings({ track }: { track: Track }) {
  const quality = useStreamQuality(track);
  const loudness = useLoudness(track);
  const rate = useFinishRate(track);
  const levelled = useSettings((s) => !s.pureSound && s.levelling);
  const kHz = quality && quality.sampleRate > 0 ? Number((quality.sampleRate / 1000).toFixed(1)) : null;
  return (
    <div className="@container">
      <div className="flex gap-2" style={{ height: READINGS_H }}>
        {!isLive(track) && (
          <Reading
            value={rate ? `${Math.round(rate.rate * 100)}` : rate === null ? "New" : "…"}
            unit={rate ? "%" : undefined}
            name="Finished"
            title={rate ? `${rate.finished} of the ${rate.plays} times you played it` : undefined}
          />
        )}
        <LiveBass />
        {loudness !== null && <Reading value={signed(loudness)} unit="dB" name="Loudness" more={levelled ? "levelled" : undefined} title="How loud the song is mastered, against YouTube's reference level" />}
        <Reading value={quality?.kbps ? String(quality.kbps) : "…"} unit={quality?.kbps ? "kbps" : undefined} name={quality ? codecName(quality) : "Stream"} more={kHz ? `${kHz} kHz` : undefined} />
      </div>
    </div>
  );
}
