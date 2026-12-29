import { Fragment, startTransition, useEffect, useMemo, useState, type ReactNode } from "react";
import { motion } from "motion/react";
import { LoaderCircle, RefreshCw } from "lucide-react";
import { forNow, MOODS } from "@shared/moods";
import type { Track } from "@shared/types";
import { AlbumCard, ArtistCard, CardRow, CardSkeletonRow, LikedSongsCard, MixCard, MoodCard, PlaylistCard, TrackCard, WorldRow } from "@/components/Cards";
import { SectionTitle } from "@/components/common";
import { comesBack } from "@/components/Page";
import { useHomeFeed } from "@/feed/homeSections";
import { useFeed } from "@/feed/store";
import { useLibrary } from "@/library/store";
import { HighlightsCard } from "@/rewind/HighlightsCard";
import { Hero } from "@/sea/Hero";
import { cn } from "@/lib/cn";

// Home: the song that's playing over the lava lake, and under it plain rows that slide up over it. The first row is always
// what you'd most likely want next.

function Row({ title, children, action, delay = 0 }: { title: string; children: ReactNode[]; action?: ReactNode; delay?: number }) {
  return (
    <motion.section aria-label={title} initial={{ opacity: 0, y: 26 }} animate={{ opacity: 1, y: 0 }} transition={{ type: "spring", stiffness: 210, damping: 27, delay }} className="mt-8 first:mt-0">
      <SectionTitle action={action}>{title}</SectionTitle>
      <CardRow>{children}</CardRow>
    </motion.section>
  );
}

/** "Refresh" for the mixes, or what the builder is doing right now */
function FeedAction() {
  const status = useFeed((s) => s.status);
  const refresh = useFeed((s) => s.refresh);
  if (status.building) {
    return (
      <span className="inline-flex items-center gap-2 text-[13px] text-ink-3">
        <LoaderCircle className="size-3.5 animate-spin" /> {status.step ?? "Updating"}…
      </span>
    );
  }
  return (
    <button onClick={() => void refresh()} title="Make today's playlists again" className="pressable inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[13px] font-semibold text-accent-ink hover:bg-accent/10">
      <RefreshCw className="size-3.5" /> Make them again
    </button>
  );
}

const fromFeed = (label: string, id: string) => ({ kind: "home" as const, label, id: `feed:${id}` });

/** the songs played last, one each */
function useRecent(limit: number): Track[] {
  const history = useLibrary((s) => s.snapshot.history);
  return useMemo(() => {
    const tracks = new Map<string, Track>();
    for (const entry of history) {
      if (!tracks.has(entry.track.id)) tracks.set(entry.track.id, entry.track);
      if (tracks.size === limit) break;
    }
    return [...tracks.values()];
  }, [history, limit]);
}

export function HomePage() {
  const snapshot = useLibrary((s) => s.snapshot);
  const loaded = useLibrary((s) => s.loaded);
  const { sections, failed, refreshing, refresh } = useHomeFeed();
  const feed = useFeed((s) => s.feed);
  const moodMixes = useFeed((s) => s.moodMixes);
  const recent = useRecent(24);

  const isNew = loaded && snapshot.history.length === 0 && snapshot.liked.length === 0 && snapshot.playlists.length === 0 && !feed?.hasHistory;
  // mood mixes you started today come first, then the playlists made for you, those that suit the time of day ahead, and
  // last the moods that could still become one. Before there's anything to go by, the moods have a row of their own and
  // play YouTube Music's own playlists for them
  const mixes = [...moodMixes, ...forNow(feed?.mixes ?? [], new Date())];
  const moods = MOODS.filter((mood) => !mixes.some((mix) => mix.mood === mood.id));
  const knowsYou = mixes.length > 0 || snapshot.history.length > 0;

  // the rows out of sight are built just after the ones in sight, so Home is there at once
  const [whole, setWhole] = useState(comesBack);
  useEffect(() => startTransition(() => setWhole(true)), []);

  const start = recent[0] ?? snapshot.liked[0]?.track;
  const popular = sections?.find((s) => s.tracks.length > 0)?.tracks[0];
  const offer = useMemo(() => (start ? { track: start, heard: true } : popular ? { track: popular, heard: false } : null), [start, popular]);

  return (
    <>
      <Hero isNew={isNew} offer={offer} />
      <div className="ground relative z-10 min-h-[60vh] pb-9 pl-9 pr-[calc(36px+var(--queue-room))] pt-4 transition-[padding] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]">
        <HighlightsCard />

        {recent.length > 0 && (
          <Row title="Jump back in">
            {recent.map((track, i) => (
              <TrackCard key={track.id} track={track} list={recent} index={i} context={{ kind: "history", label: "Recently played", id: "history" }} />
            ))}
          </Row>
        )}

        {knowsYou && (
          <Row title="Made for you" action={<FeedAction />} delay={0.05}>
            {[...mixes.map((mix) => <MixCard key={mix.id} mix={mix} />), ...moods.map((mood) => <MoodCard key={mood.id} mood={mood} />)]}
          </Row>
        )}

        {(snapshot.playlists.length > 0 || snapshot.liked.length > 0) && (
          <Row title="Your playlists" delay={0.1}>
            {[
              ...(snapshot.liked.length > 0 ? [<LikedSongsCard key="liked" count={snapshot.liked.length} tracks={snapshot.liked.map((l) => l.track)} />] : []),
              ...snapshot.playlists.map((p) => <PlaylistCard key={p.id} playlist={p} />),
            ]}
          </Row>
        )}

        {whole && feed && feed.newReleases.length > 0 && (
          <Row title="New releases for you">
            {feed.newReleases.map((r) => (
              <AlbumCard key={r.album.id} album={r.album} subtitle={`${r.album.kind ?? "Album"} by ${r.artist.name}`} badge={r.isNew ? "New" : undefined} />
            ))}
          </Row>
        )}

        {whole && feed && feed.onRepeat.length > 0 && (
          <Row title="On repeat">
            {feed.onRepeat.map((track, i) => (
              <TrackCard key={track.id} track={track} list={feed.onRepeat} index={i} context={fromFeed("On repeat", "on-repeat")} />
            ))}
          </Row>
        )}

        {whole && feed && feed.topArtists.length > 0 && <Row title="Your top artists">{feed.topArtists.map((a) => <ArtistCard key={a.id} artist={a} />)}</Row>}

        {whole && feed && feed.rediscover.length > 0 && (
          <Row title="Forgotten favourites">
            {feed.rediscover.map((track, i) => (
              <TrackCard key={track.id} track={track} list={feed.rediscover} index={i} context={fromFeed("Forgotten favourites", "rediscover")} />
            ))}
          </Row>
        )}

        {sections === null && !failed && (
          <div className="mt-8 first:mt-0">
            <div className="skeleton mb-4 h-6 w-48 rounded-md" />
            <CardSkeletonRow />
          </div>
        )}
        {(whole ? sections : sections?.slice(0, 2))?.map((section, i) => (
          <Fragment key={`${section.title}-${i}`}>
            <WorldRow section={section} />
            {i === 0 && !knowsYou && <Row title="Pick a mood">{moods.map((mood) => <MoodCard key={mood.id} mood={mood} line="Music to match" />)}</Row>}
          </Fragment>
        ))}

        <div className="mt-10 grid place-items-center">
          <button
            onClick={() => void refresh()}
            disabled={refreshing}
            title="Ask YouTube Music for the newest songs now, and look for new releases from your artists"
            className="glass-control pressable inline-flex h-10 items-center gap-2 rounded-full px-5 text-[14px] font-semibold hover:brightness-125 disabled:opacity-70"
          >
            <RefreshCw className={cn("size-4", refreshing && "animate-spin")} />
            {refreshing ? "Checking…" : "Check for new songs"}
          </button>
        </div>
      </div>
    </>
  );
}
