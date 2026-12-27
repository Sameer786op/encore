import { useState } from "react";
import { motion } from "motion/react";
import { Music4 } from "lucide-react";
import { AUDIUS_GENRES } from "@shared/sources";
import type { Track } from "@shared/types";
import { Chips } from "@/components/Chips";
import { BigPlayButton, EmptyState, PageTitle, ShuffleButton } from "@/components/common";
import { FindField } from "@/components/ListTools";
import { TrackList } from "@/components/TrackList";
import { useSettled } from "./RadioPage";
import { useAsync } from "./useAsync";
import { usePlayCollection } from "./usePlayCollection";

// Audius: songs their artists put up themselves, free to stream, all of them at 320 kbps. What's played most this week, by
// genre, and a search of its own.

const ALL = "All";

function RowsSkeleton() {
  return (
    <div className="flex flex-col gap-3">
      {Array.from({ length: 9 }, (_, i) => (
        <div key={i} className="flex items-center gap-3">
          <div className="skeleton size-10 rounded-[10px]" />
          <div className="flex-1">
            <div className="skeleton h-3.5 w-1/3 rounded" />
            <div className="skeleton mt-2 h-3 w-1/5 rounded" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function AudiusPage() {
  const [genre, setGenre] = useState(ALL);
  const [query, setQuery] = useState("");
  const words = useSettled(query.trim());
  const searching = words.length >= 2;
  const { data, error, retry } = useAsync<Track[]>(
    () => (searching ? window.encore.audius.search(words).then((r) => r.tracks) : window.encore.audius.trending(genre === ALL ? undefined : genre)),
    searching ? `find:${words}` : genre,
  );
  const tracks = data ?? [];
  const label = searching ? `Audius: "${words}"` : genre === ALL ? "Popular on Audius" : `${genre} on Audius`;
  const context = { kind: "home" as const, label, id: `audius:${label}` };
  const { play, shuffle, playing, loading } = usePlayCollection(tracks, context);

  return (
    <div className="px-9 pb-10 pt-[84px]">
      <PageTitle title="Audius" />
      <p className="mt-2 max-w-[760px] text-pretty text-[14px] leading-relaxed text-ink-2">Songs their artists share for free: electronic, hip-hop, phonk, remixes and more. Every one plays at 320 kbps.</p>
      <div className="mb-6 mt-6 flex flex-wrap items-center gap-2">
        <FindField value={query} onChange={setQuery} placeholder="Find on Audius" className="mr-1 h-8" />
        <Chips label="Genres" value={searching ? null : genre} options={[ALL, ...AUDIUS_GENRES].map((g) => ({ id: g, name: g }))} onChange={(next) => (setQuery(""), setGenre(next))} />
      </div>
      {error ? (
        <EmptyState
          icon={<Music4 className="size-7" />}
          title="Audius isn't answering"
          body="Check your connection and try again."
          action={
            <button onClick={retry} className="glass-control pressable rounded-full px-5 py-2.5 text-[13.5px] font-semibold text-ink hover:brightness-125">
              Try again
            </button>
          }
        />
      ) : !data ? (
        <RowsSkeleton />
      ) : tracks.length === 0 ? (
        <p className="py-16 text-center text-[13.5px] text-ink-3">{searching ? `Nothing on Audius for "${words}".` : "Nothing here this week."}</p>
      ) : (
        <motion.div key={label} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.32, ease: [0.32, 0.72, 0, 1] }}>
          <div className="mb-6 flex items-center gap-2.5">
            <BigPlayButton playing={playing} loading={loading} onClick={play} label={`Play ${label}`} />
            <ShuffleButton onClick={shuffle} />
          </div>
          <TrackList tracks={tracks} context={context} showAlbum={false} />
        </motion.div>
      )}
    </div>
  );
}
