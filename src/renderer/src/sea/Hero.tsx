import { useEffect } from "react";
import { motion } from "motion/react";
import { Import, MicVocal, Pause, Play, Search } from "lucide-react";
import { isLive, type Track } from "@shared/types";
import { useProfile } from "@/accounts/profile";
import { Artwork } from "@/components/Artwork";
import { ArtistLinks } from "@/components/common";
import { goSearch } from "@/components/TopBar";
import { trackMenu } from "@/components/trackMenu";
import { artAt } from "@/lib/art";
import { cn } from "@/lib/cn";
import { artistNames, greeting } from "@/lib/format";
import { navigate } from "@/nav/store";
import { SCREEN, useOfficial } from "@/player/official";
import { useCurrentTrack, usePlayer } from "@/player/store";
import { findSong, useAsHeard } from "@/stations/store";
import { openMenu } from "@/ui/menu";
import { useView } from "@/ui/view";
import { useWindowSize } from "@/ui/windowSize";
import { LiquidFill } from "@/visuals/liquid/Liquid";
import { WaterFill } from "@/visuals/liquid/Water";
import { SeaSpot } from "./SeaSpot";
import { QUEUE_SPACE } from "./SeaStage";
import { heroHeight, useAtSea, useSea } from "./store";

// The top of Home: the song that's playing standing over the lava lake, with its name and what you can do with it. It stays
// where it is while Home's rows slide up over it. Before anything has played it says what to do first.

/** from the top of the window to the cover, under the strip */
const TOP = 78;
const SIDE = 38;
/** what the song's name and its buttons need beside a screen; with less than that it goes to the corner instead */
const NAME = 340;

/** the cover where there's no lake: the same clear water round it, warm at its foot */
function FramedCover({ track, size, left = SIDE, onPlay }: { track: Track; size: number; left?: number; onPlay?: () => void }) {
  return (
    <button
      onClick={() => (onPlay ? onPlay() : useView.getState().openFullscreen(true))}
      onContextMenu={(e) => openMenu(e, trackMenu(track))}
      aria-label={onPlay ? `Play ${track.title}` : "Open the full-screen player"}
      className="absolute rounded-[26px] p-[11px] shadow-[inset_0_1.5px_1px_rgb(255_255_255/0.8),inset_0_-1.5px_1px_var(--lava-4),inset_0_0_0_1px_var(--water-rim),0_18px_60px_-14px_color-mix(in_srgb,var(--lava-3)_70%,transparent)] [background:linear-gradient(180deg,rgb(255_255_255/0.42),rgb(255_255_255/0.12)_34%,rgb(255_255_255/0.08)_66%,color-mix(in_srgb,var(--lava-3)_72%,transparent))]"
      style={{ left, top: TOP, width: size, height: size }}
    >
      <Artwork src={track.artwork ? artAt(track.artwork, 600) : undefined} className="size-full rounded-[16px]" />
    </button>
  );
}

const PILL = "pressable relative isolate inline-flex h-[50px] items-center gap-2.5 rounded-full px-7 text-[15.5px] font-bold";
/** the one in lava, and the ones in clear water beside it */
const HOT = `${PILL} text-on-lava`;
const WATER = `${PILL} hover:brightness-110`;
/** keeps words readable over the lake's brighter spots */
const OVER = "[filter:drop-shadow(0_1px_3px_rgb(var(--backdrop-tint)/0.55))_drop-shadow(0_2px_18px_rgb(var(--backdrop-tint)/0.8))]";

function Playing({ track: on, size, width }: { track: Track; size: number; width: number }) {
  const playing = usePlayer((s) => s.status === "playing" || s.status === "loading");
  const track = useAsHeard(on) ?? on;
  const live = isLive(on);
  const { length } = track.title;
  return (
    <motion.div
      key={track.id}
      initial={{ opacity: 0, x: 18 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ type: "spring", stiffness: 240, damping: 28, opacity: { duration: 0.3 } }}
      className="pointer-events-auto absolute flex flex-col justify-center pr-10 transition-[left] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]"
      style={{ left: SIDE + width + (width > size ? 42 : 54), right: "var(--queue-room)", top: TOP, height: size - 8 }}
    >
      <div className={OVER}>
      {/* its padding leaves room for the marks over and under letters, which the two-line limit would cut off */}
      <h1 title={track.title} className="lit -mt-[0.2em] line-clamp-2 pb-[0.08em] pt-[0.2em] font-display font-bold leading-[1.08] tracking-[-0.045em]" style={{ fontSize: Math.min(84, size * (length > 38 ? 0.128 : length > 20 ? 0.163 : 0.206)) }}>
        {track.title}
      </h1>
      <ArtistLinks artists={track.artists} className="mt-2 block text-[18px] font-semibold text-ink/85" />
      </div>
      <div className="mt-6 flex flex-wrap gap-3">
        <button onClick={() => usePlayer.getState().togglePlay()} className={cn(HOT, "min-w-[128px] justify-center")}>
          <LiquidFill r={25} />
          {playing ? <Pause className="size-[18px]" fill="currentColor" strokeWidth={0} /> : <Play className="size-[18px]" fill="currentColor" strokeWidth={0} />}
          {playing ? "Pause" : "Play"}
        </button>
        {!live ? (
          <button onClick={() => useView.getState().openFullscreen(true)} className={WATER}>
            <WaterFill r={25} />
            <MicVocal className="size-[18px]" /> Lyrics
          </button>
        ) : (
          track !== on && (
            <button onClick={() => findSong(track.title)} title="Look it up, to play it whole and keep it" className={WATER}>
              <WaterFill r={25} />
              <Search className="size-[18px]" strokeWidth={2.4} /> Find this song
            </button>
          )
        )}
      </div>
    </motion.div>
  );
}

/** a song to start with, standing at the other side: one press and there's music */
function Offer({ track, size, left, heard }: { track: Track; size: number; left: number; heard: boolean }) {
  const atSea = useAtSea();
  const under = useSea((s) => s.under);
  const play = () => usePlayer.getState().playTracks([track], 0, { kind: "home", label: heard ? "Recently played" : "Popular now", id: "home:start" });
  useEffect(() => {
    useSea.setState({ offer: track });
    return () => useSea.setState({ offer: null });
  }, [track]);
  return (
    <>
      <div className={cn("pointer-events-none absolute text-right", OVER)} style={{ right: `calc(100% - ${left - 34}px)`, bottom: 58, maxWidth: 230 }}>
        <span className="block text-[13.5px] font-semibold text-ink/85">{heard ? "Play it again" : "Popular now"}</span>
        <b className="mt-1 line-clamp-2 font-display text-[19px] font-bold leading-[1.2] tracking-[-0.03em]">{track.title}</b>
        <span className="mt-0.5 block truncate text-[13.5px] font-semibold text-ink/85">{artistNames(track.artists)}</span>
      </div>
      {atSea ? (
        !under && (
          <div className="absolute" style={{ left, top: TOP }}>
            <SeaSpot track={track} size={size} at={{ x: left, y: TOP }} pane="cover" onPlay={play} />
          </div>
        )
      ) : (
        <div className="pointer-events-auto">
          <FramedCover track={track} size={size} left={left} onPlay={play} />
        </div>
      )}
    </>
  );
}

/** nothing has played yet */
function Start({ isNew }: { isNew: boolean }) {
  const name = useProfile((s) => s.profile?.firstName);
  return (
    <motion.div initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ type: "spring", stiffness: 240, damping: 28 }} className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col justify-center px-[38px] [&>*]:pointer-events-auto [&>*]:self-start" style={{ top: TOP - 16 }}>
      <h1 className="lit pb-[0.08em] font-display text-[clamp(38px,4.2vw,58px)] font-bold leading-[1.06] tracking-[-0.045em]">{isNew ? "What do you want to hear?" : `${greeting()}${name ? `, ${name}` : ""}`}</h1>
      <p className={cn("mt-3 max-w-[540px] text-[17px] font-semibold leading-snug text-ink/85", OVER)}>
        {isNew ? "Search for any song and press play. Or bring in your playlists from Spotify, YouTube Music and Apple Music." : "Pick a song below, or search for one."}
      </p>
      <div className="mt-6 flex flex-wrap gap-3">
        <button onClick={goSearch} className={HOT}>
          <LiquidFill r={25} />
          <Search className="size-[18px]" strokeWidth={2.4} /> Search
        </button>
        {isNew && (
          <button onClick={() => navigate({ name: "import" })} className={WATER}>
            <WaterFill r={25} />
            <Import className="size-[18px]" /> Bring in your music
          </button>
        )}
      </div>
    </motion.div>
  );
}

export function Hero({ isNew, offer }: { isNew: boolean; offer: { track: Track; heard: boolean } | null }) {
  const track = useCurrentTrack();
  const atSea = useAtSea();
  const under = useSea((s) => s.under);
  const { width, height } = useWindowSize();
  const tall = heroHeight(height);
  // its foot stands clear of where the lake fades into the rows
  const size = tall - TOP - 38;
  const queue = usePlayer((s) => s.queueOpen) ? QUEUE_SPACE : 0;
  // while YouTube's own player has the song, the cover is a screen; once the rows come up to it that goes to the corner,
  // and the cover is back
  const opened = useOfficial((s) => s.opened !== null);
  const touched = useSea((s) => s.touched);
  const screen = opened && !touched && width - queue - SIDE - size * SCREEN >= NAME;
  const wide = screen ? Math.round(size * SCREEN) : size;
  return (
    <section aria-label={track ? "Playing now" : "Start here"} className="pointer-events-none sticky top-0 z-0 overflow-hidden" style={{ height: tall }}>
      {track && !atSea && (
        <>
          <div aria-hidden className="absolute inset-0 overflow-hidden [mask-image:linear-gradient(100deg,black_20%,transparent_86%)]">
            <div className="absolute -inset-16 opacity-80 [filter:blur(70px)_saturate(1.4)_brightness(0.45)] moss:opacity-55 moss:[filter:blur(70px)_saturate(1.3)_brightness(1.1)]">
              <Artwork key={track.id} src={track.artwork} className="size-full" />
            </div>
          </div>
          {/* the glow of a lake that isn't drawn */}
          <div aria-hidden className="absolute inset-0 bg-[radial-gradient(80%_70%_at_30%_118%,color-mix(in_srgb,var(--lava-3)_62%,transparent),transparent_72%)]" />
          {!screen && (
            <div className="pointer-events-auto">
              <FramedCover key={track.id} track={track} size={size} />
            </div>
          )}
        </>
      )}
      {track && (atSea || screen) && !under && (
        // the water round the cover is wider than the cover, and needs its room
        <div className="absolute" style={{ left: SIDE, top: TOP }}>
          <SeaSpot track={track} size={size} width={wide} at={{ x: SIDE, y: TOP }} pane="cover" />
        </div>
      )}
      {track ? <Playing track={track} size={size} width={wide} /> : <Start isNew={isNew} />}
      {!track && offer && width - queue >= 1180 && <Offer {...offer} size={size} left={width - queue - size - 64} />}
    </section>
  );
}
