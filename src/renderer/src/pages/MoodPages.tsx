import { useEffect, useMemo } from "react";
import { BookmarkPlus, Ellipsis, LoaderCircle, Smile } from "lucide-react";
import { moodById, type MoodId } from "@shared/moods";
import type { LibraryMoods, Track } from "@shared/types";
import { CardGrid, MoodSongsCard } from "@/components/Cards";
import { CollectionHeader } from "@/components/CollectionHeader";
import { BigPlayButton, EmptyState, IconButton, PageTitle, ShuffleButton } from "@/components/common";
import { useTrackFinder } from "@/components/ListTools";
import { bestCover, LitCover } from "@/components/MixCover";
import { TrackList } from "@/components/TrackList";
import { queueEntries } from "@/components/trackMenu";
import { keepPlaylist } from "@/feed/keep";
import { useLibraryMoods } from "@/feed/libraryMoods";
import { formatTotal, plural } from "@/lib/format";
import { openMenu } from "@/ui/menu";
import { usePlayCollection } from "./usePlayCollection";

// Songs by mood: everything you like, keep in playlists or play, grouped by how it feels. The groups keep themselves up to
// date; saving one as a playlist keeps it as it is.

function useMoods() {
  const moods = useLibraryMoods((s) => s.moods);
  const init = useLibraryMoods((s) => s.init);
  useEffect(init, [init]);
  return moods;
}

/** a picture for each group, and not the same one twice while there are others */
function coversOf(moods: LibraryMoods | null): (string | undefined)[] {
  const used = new Set<string>();
  return (moods?.groups ?? []).map(({ tracks }) => {
    const picture = bestCover(tracks, used) ?? bestCover(tracks);
    if (picture) used.add(picture);
    return picture;
  });
}

export function MoodsPage() {
  const moods = useMoods();
  const looking = !!moods && moods.known < moods.total;
  const covers = useMemo(() => coversOf(moods), [moods]);
  return (
    <div className="px-9 pb-10 pt-[84px]">
      <PageTitle title="Songs by mood" />
      <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-ink-2">Your liked songs, your playlists and what you play, grouped by how each song feels. New songs join by themselves.</p>
      {looking && (
        <p role="status" className="mt-4 inline-flex items-center gap-2 text-[13.5px] text-ink-3">
          <LoaderCircle className="size-3.5 animate-spin" />
          Getting to know your songs: {moods.known.toLocaleString()} of {moods.total.toLocaleString()} so far
        </p>
      )}
      {moods && moods.groups.length > 0 && (
        <div className="mt-6">
          <CardGrid>
            {moods.groups.map(({ mood, tracks }, i) => (
              <MoodSongsCard key={mood} mood={moodById(mood)} tracks={tracks} art={covers[i]} />
            ))}
          </CardGrid>
        </div>
      )}
      {moods && moods.total === 0 && <EmptyState icon={<Smile className="size-7" />} title="Your songs will sort themselves here" body="Like a few songs or play them, and they're grouped by mood on their own." />}
    </div>
  );
}

const NONE: Track[] = [];

export function MoodSongsPage({ id }: { id: MoodId }) {
  const moods = useMoods();
  const mood = moodById(id);
  const tracks = moods?.groups.find((g) => g.mood === id)?.tracks ?? NONE;
  const context = { kind: "mix" as const, label: `Your ${mood.name} songs`, id: `yours-${id}` };
  const { play, shuffle, playing, loading } = usePlayCollection(tracks, context);
  const finder = useTrackFinder(tracks, "mood-songs", "Newest first");
  if (!moods) return null;
  return (
    <div className="px-9 pb-16 pt-[88px]">
      <CollectionHeader
        art={<LitCover name={mood.name} colors={mood.colors} art={bestCover(tracks)} className="size-full" />}
        kind="Songs by mood"
        title={mood.name}
        meta={
          <span>
            {plural(tracks.length, "song")}
            {tracks.length > 0 && `, ${formatTotal(tracks)}`}
          </span>
        }
        actions={
          tracks.length > 0 && (
            <>
              <BigPlayButton playing={playing} loading={loading} onClick={play} label={`Play your ${mood.name} songs`} />
              <ShuffleButton onClick={shuffle} />
              <IconButton label="Save as a playlist" onClick={() => keepPlaylist(mood.name, tracks)}>
                <BookmarkPlus className="size-6" />
              </IconButton>
              <IconButton label="More options" onClick={(e) => openMenu(e, queueEntries(tracks, mood.name))}>
                <Ellipsis className="size-6" />
              </IconButton>
            </>
          )
        }
      />
      {tracks.length === 0 ? (
        <EmptyState icon={<Smile className="size-7" />} title={`No ${mood.name.toLowerCase()} songs yet`} body="They show up here as you like and play more music." />
      ) : (
        <>
          {finder.toolbar}
          <div className="mt-3">{finder.noMatches ?? <TrackList tracks={finder.tracks} context={context} numbered />}</div>
        </>
      )}
    </div>
  );
}
