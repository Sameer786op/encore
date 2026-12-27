import { ChevronRight, LoaderCircle } from "lucide-react";
import type { Station, Track } from "@shared/types";
import { CardGrid, CardRow, CardSkeletonRow, StationCard, TrackCard } from "@/components/Cards";
import { SectionTitle } from "@/components/common";
import { TrackList } from "@/components/TrackList";
import { navigate } from "@/nav/store";
import { kindName, useCountry } from "@/pages/RadioPage";
import { useAsync } from "@/pages/useAsync";
import { useSettings } from "@/settings/store";
import { fold, matchesQuery } from "@/lib/search";
import { useSearch } from "./store";

// What the free sources beside YouTube Music bring to Search: songs on Audius and radio stations. Before anything is typed,
// a row of each to look around in; after a search, what they have for it, under YouTube Music's own results.

const MORE = "pressable inline-flex items-center gap-0.5 rounded-full px-2.5 py-1 text-[13px] font-semibold text-accent-ink hover:bg-accent/10";

function RadioRow() {
  const near = useCountry();
  const { data, error } = useAsync<Station[]>(() => window.encore.stations.browse("near"), "near");
  if (error || data?.length === 0) return null;
  const label = `Radio: ${kindName("near", near)}`;
  return (
    <section aria-label="Live radio" className="mb-9">
      <SectionTitle
        action={
          <button onClick={() => navigate({ name: "radio" })} className={MORE}>
            All stations <ChevronRight className="size-4" />
          </button>
        }
      >
        Live radio
      </SectionTitle>
      {data ? <CardRow>{data.slice(0, 16).map((station, i) => <StationCard key={station.track.id} station={station} list={data} index={i} label={label} />)}</CardRow> : <CardSkeletonRow />}
    </section>
  );
}

function AudiusRow() {
  const { data, error } = useAsync<Track[]>(() => window.encore.audius.trending(), "trending");
  if (error || data?.length === 0) return null;
  const context = { kind: "home" as const, label: "Popular on Audius", id: "audius:Popular on Audius" };
  return (
    <section aria-label="Popular on Audius" className="mb-9">
      <SectionTitle
        action={
          <button onClick={() => navigate({ name: "audius" })} className={MORE}>
            More on Audius <ChevronRight className="size-4" />
          </button>
        }
      >
        Popular on Audius, at 320 kbps
      </SectionTitle>
      {data ? <CardRow>{data.slice(0, 16).map((track, i) => <TrackCard key={track.id} track={track} list={data} index={i} context={context} />)}</CardRow> : <CardSkeletonRow />}
    </section>
  );
}

/** a row of each, for looking around before a search */
export function FreeRows() {
  const { audius, radio } = useSettings((s) => s.sources);
  return (
    <>
      {radio && <RadioRow />}
      {audius && <AudiusRow />}
    </>
  );
}

const SHOWN = 5;

/** under YouTube Music's results: the songs on Audius and the stations that fit the search */
export function FreeResults({ query }: { query: string }) {
  const free = useSearch((s) => s.free);
  const setTab = useSearch((s) => s.setTab);
  if (!free || fold(free.query) !== fold(query)) return null;
  // Audius answers anything with something: here only songs with the words searched for in their name or their artist's
  const songs = free.tracks.filter((t) => matchesQuery(query, t.title, ...t.artists.map((a) => a.name)));
  return (
    <>
      {songs.length > 0 && (
        <section aria-label="On Audius" className="mt-9">
          <SectionTitle
            action={
              <button onClick={() => setTab("audius")} className={MORE}>
                Show all <ChevronRight className="size-4" />
              </button>
            }
          >
            On Audius, at 320 kbps
          </SectionTitle>
          <TrackList tracks={songs.slice(0, SHOWN)} context={{ kind: "search", label: `"${query}" on Audius`, id: `audius:${query}` }} showAlbum={false} />
        </section>
      )}
      {free.stations.length > 0 && (
        <section aria-label="Radio stations" className="mt-9">
          <SectionTitle
            action={
              free.stations.length > 6 && (
                <button onClick={() => setTab("radio")} className={MORE}>
                  Show all <ChevronRight className="size-4" />
                </button>
              )
            }
          >
            Radio stations
          </SectionTitle>
          <CardRow>
            {free.stations.slice(0, 14).map((station, i) => (
              <StationCard key={station.track.id} station={station} list={free.stations} index={i} label={`Radio: "${query}"`} />
            ))}
          </CardRow>
        </section>
      )}
    </>
  );
}

/** the Audius and Radio tabs */
export function FreeTab({ tab, query }: { tab: "audius" | "radio"; query: string }) {
  const free = useSearch((s) => s.free);
  const loading = useSearch((s) => s.freeLoading);
  const loadingMore = useSearch((s) => s.loadingMore);
  const loadMore = useSearch((s) => s.loadMoreFree);
  const here = free && fold(free.query) === fold(query) ? free : null;
  if (!here) {
    return loading ? (
      <div className="grid place-items-center py-16 text-ink-3">
        <LoaderCircle className="size-6 animate-spin" />
      </div>
    ) : (
      <p className="py-10 text-[14px] text-ink-2">{tab === "audius" ? "Audius" : "The station directory"} isn't answering right now.</p>
    );
  }
  if (tab === "radio") {
    if (here.stations.length === 0) return <p className="py-10 text-[14px] text-ink-2">No station called "{query}" is on the air.</p>;
    return (
      <section>
        <SectionTitle>Radio stations</SectionTitle>
        <CardGrid>
          {here.stations.map((station, i) => (
            <StationCard key={station.track.id} station={station} list={here.stations} index={i} label={`Radio: "${query}"`} />
          ))}
        </CardGrid>
      </section>
    );
  }
  if (here.tracks.length === 0) return <p className="py-10 text-[14px] text-ink-2">Nothing on Audius for "{query}".</p>;
  return (
    <section>
      <SectionTitle>On Audius, at 320 kbps</SectionTitle>
      <TrackList tracks={here.tracks} context={{ kind: "search", label: `"${query}" on Audius`, id: `audius:${query}` }} showAlbum={false} />
      {here.more && (
        <div className="mt-4 flex justify-center">
          <button onClick={() => void loadMore()} disabled={loadingMore} className="glass-control pressable inline-flex h-9 items-center gap-2 rounded-full px-5 text-[13px] font-semibold text-ink hover:brightness-125 disabled:opacity-70">
            {loadingMore && <LoaderCircle className="size-4 animate-spin" />}
            {loadingMore ? "Loading more songs" : "Show more songs"}
          </button>
        </div>
      )}
    </section>
  );
}
