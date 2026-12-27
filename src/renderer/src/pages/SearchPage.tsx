import { Fragment, useState } from "react";
import { motion } from "motion/react";
import { Clock3, LoaderCircle, Play, RefreshCw, Search, SearchX, X } from "lucide-react";
import type { LyricMatch, LyricWord, SearchResults, SearchTab } from "@shared/types";
import { Artwork } from "@/components/Artwork";
import { AlbumCard, ArtistCard, CardGrid, CardRow, CardSkeletonRow, RemotePlaylistCard, TrackCard, WorldRow } from "@/components/Cards";
import { EmptyState, PageTitle, SectionTitle, SPRING } from "@/components/common";
import { Label } from "@/components/home/Tile";
import { SearchBox } from "@/components/TopBar";
import { TrackList } from "@/components/TrackList";
import { useHomeFeed } from "@/feed/homeSections";
import { navigate } from "@/nav/store";
import { usePlayer } from "@/player/store";
import { FreeResults, FreeRows, FreeTab } from "@/search/Free";
import { useSearch } from "@/search/store";
import { useSettings } from "@/settings/store";
import { artistNames, formatTime } from "@/lib/format";
import { cn } from "@/lib/cn";

function TopResult({ results }: { results: SearchResults }) {
  const top = results.top;
  if (!top) return null;
  const art = top.kind === "track" ? top.track.artwork : top.kind === "album" ? top.album.artwork : top.artist.artwork;
  const title = top.kind === "track" ? top.track.title : top.kind === "album" ? top.album.title : top.artist.name;
  const kind = top.kind === "track" ? "Song" : top.kind === "album" ? (top.album.kind ?? "Album") : "Artist";
  const byline = top.kind === "track" ? artistNames(top.track.artists) : top.kind === "album" ? artistNames(top.album.artists) : null;
  const open = () => {
    if (top.kind === "track") usePlayer.getState().playTracks([top.track, ...results.tracks.filter((t) => t.id !== top.track.id)], 0, { kind: "search", label: `"${results.query}"` });
    else if (top.kind === "album") navigate({ name: "album", id: top.album.id });
    else navigate({ name: "artist", id: top.artist.id });
  };
  return (
    <motion.div
      role="button"
      tabIndex={0}
      onClick={open}
      onKeyDown={(e) => e.key === "Enter" && open()}
      whileTap={{ scale: 0.985 }}
      transition={{ type: "spring", stiffness: 500, damping: 34 }}
      className="tile group relative isolate flex flex-1 items-center gap-5 overflow-hidden p-4 pr-20 transition-[filter] duration-300 hover:brightness-110 @3xl:flex-col @3xl:items-start @3xl:justify-end @3xl:gap-0 @3xl:p-6"
    >
      <Artwork
        src={art}
        className={cn(
          "size-20 shadow-[0_0_0_1px_var(--ring)] @3xl:mb-auto @3xl:size-32",
          top.kind === "artist" ? "rounded-full" : "rounded-[18px]",
        )}
      />
      <div className="min-w-0 @3xl:mt-5 @3xl:w-full">
        <Label>
          {kind}
        </Label>
        <div className="mt-1.5 line-clamp-2 pb-[0.06em] font-display text-[26px] font-bold leading-[1.04] tracking-[-0.04em] @3xl:text-[34px]">{title}</div>
        {byline && <div className="mt-1 truncate text-[13.5px] text-ink-2">{byline}</div>}
      </div>
      <div className="absolute bottom-1/2 right-5 grid size-11 translate-y-1/2 scale-90 place-items-center rounded-full molten opacity-0 transition-[opacity,scale] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] group-hover:scale-100 group-hover:opacity-100 @3xl:bottom-5 @3xl:translate-y-0">
        <Play className="ml-0.5 size-5" fill="currentColor" strokeWidth={0} />
      </div>
    </motion.div>
  );
}

/** a song found by its lyrics starts a breath before the line, so the line isn't cut into */
function playFromLine(match: LyricMatch, query: string): void {
  usePlayer.getState().playTracks([match.track], 0, { kind: "search", label: `"${query}"` }, match.time === null ? 0 : Math.max(0, match.time - 1.5));
}

/** a lyric line with the words searched for lit, each fading up in turn */
function LyricLineWords({ words, animate = true }: { words: LyricWord[]; animate?: boolean }) {
  return (
    <>
      {words.map((word, i) => (
        <Fragment key={i}>
          {i > 0 && " "}
          <motion.span
            initial={animate ? { opacity: 0.25 } : false}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.45, delay: 0.12 + i * 0.045, ease: [0.22, 1, 0.36, 1] }}
            className={word.hit ? "text-accent-ink" : "text-ink-2"}
          >
            {word.text}
          </motion.span>
        </Fragment>
      ))}
    </>
  );
}

/** the best song found by its lyrics: the line itself, big, between the lines around it */
function LyricCard({ match, query }: { match: LyricMatch; query: string }) {
  const play = () => playFromLine(match, query);
  const from = match.time === null ? "Play" : `Play from ${formatTime(Math.max(0, match.time - 1.5))}`;
  return (
    <motion.div
      role="button"
      tabIndex={0}
      aria-label={`${from}: ${match.track.title} by ${artistNames(match.track.artists)}`}
      onClick={play}
      onKeyDown={(e) => e.key === "Enter" && play()}
      whileTap={{ scale: 0.99 }}
      transition={{ type: "spring", stiffness: 500, damping: 34 }}
      className="tile group relative isolate flex items-center gap-6 overflow-hidden p-5 transition-[filter] duration-300 hover:brightness-110"
    >
      <Artwork src={match.track.artwork} className="size-28 shrink-0 rounded-[18px] shadow-[0_0_0_1px_var(--ring)]" />
      <div className="min-w-0 flex-1">
        {match.before && <p className="truncate text-[13.5px] text-ink-3">{match.before}</p>}
        <blockquote className="my-1.5 font-display text-[23px] font-bold leading-[1.18] tracking-[-0.03em] @3xl:text-[27px]">
          {match.lines.map((line, i) => (
            <span key={i} className="block">
              <LyricLineWords words={line} />
            </span>
          ))}
        </blockquote>
        {match.after && <p className="truncate text-[13.5px] text-ink-3">{match.after}</p>}
        <div className="mt-3.5 flex min-w-0 items-center gap-2 text-[13.5px]">
          <span className="truncate">
            <span className="font-semibold text-ink">{match.track.title}</span>
            <span className="text-ink-2"> · {artistNames(match.track.artists)}</span>
          </span>
        </div>
      </div>
      <span className="pressable inline-flex h-10 shrink-0 items-center gap-2 self-end rounded-full molten px-4 text-[13px] font-semibold transition-[scale] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] group-hover:scale-105">
        <Play className="size-4" fill="currentColor" strokeWidth={0} />
        {from}
      </span>
    </motion.div>
  );
}

/** "From the lyrics": songs found by a line of their words, for a search that reads like one */
function FromTheLyrics({ query }: { query: string }) {
  const lyrics = useSearch((s) => s.lyrics);
  if (!lyrics || lyrics.matches.length === 0 || lyrics.query.toLowerCase() !== query.toLowerCase()) return null;
  const [first, ...others] = lyrics.matches;
  return (
    <motion.section
      aria-label="From the lyrics"
      initial={{ opacity: 0, height: 0, overflow: "hidden" }}
      animate={{ opacity: 1, height: "auto", transitionEnd: { overflow: "visible" } }}
      transition={{ height: { type: "spring", stiffness: 260, damping: 32 }, opacity: { duration: 0.3 } }}
    >
      <div className="pb-9">
        <SectionTitle>From the lyrics</SectionTitle>
        <LyricCard match={first} query={lyrics.query} />
        {others.length > 0 && (
          <div className="mt-2 flex flex-col">
            {others.map((match) => (
              <button
                key={match.track.id}
                onClick={() => playFromLine(match, lyrics.query)}
                className="group flex w-full items-center gap-3 rounded-[14px] px-3 py-2 text-left transition-colors duration-200 hover:bg-[var(--row-hover)]"
              >
                <Artwork src={match.track.artwork} className="size-10 shrink-0 rounded-[10px]" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14px] font-medium text-ink">
                    {match.track.title}
                    <span className="font-normal text-ink-3"> · {artistNames(match.track.artists)}</span>
                  </div>
                  <div className="truncate text-[13px]">
                    “<LyricLineWords words={match.lines.flat()} animate={false} />”
                  </div>
                </div>
                {match.time !== null && <span className="shrink-0 text-[12.5px] tabular-nums text-ink-3">{formatTime(Math.max(0, match.time - 1.5))}</span>}
              </button>
            ))}
          </div>
        )}
      </div>
    </motion.section>
  );
}

/** search again right away instead of using what was kept from the last 10 minutes */
function RefreshResults() {
  const refresh = useSearch((s) => s.refresh);
  const loading = useSearch((s) => s.loading);
  return (
    <button
      onClick={refresh}
      disabled={loading}
      title="Ask YouTube Music again for the newest results"
      className="pressable inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[13px] font-semibold text-accent-ink hover:bg-accent/10 disabled:opacity-70"
    >
      <RefreshCw className={cn("size-3.5", loading && "animate-spin")} /> Refresh
    </button>
  );
}

function SearchSkeleton() {
  return (
    <div className="mt-2 grid grid-cols-1 gap-6 @3xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <div className="skeleton h-[112px] rounded-[22px] @3xl:h-[236px]" />
      <div className="flex flex-col gap-3">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="flex items-center gap-3">
            <div className="skeleton size-10 rounded-[10px]" />
            <div className="flex-1">
              <div className="skeleton h-3.5 w-2/3 rounded" />
              <div className="skeleton mt-2 h-3 w-1/3 rounded" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** what others are playing, while you make up your mind */
function Popular() {
  const { sections } = useHomeFeed();
  return <>{sections ? sections.slice(0, 3).map((section) => <WorldRow key={section.title} section={section} />) : <CardSkeletonRow />}</>;
}

function RecentSearches() {
  const recent = useSearch((s) => s.recent);
  const submit = useSearch((s) => s.submit);
  const forget = useSearch((s) => s.forgetRecent);
  const clear = useSearch((s) => s.clearRecent);
  if (recent.length === 0) return null;
  return (
    <section className="mb-9 max-w-2xl">
      <SectionTitle
        action={
          <button onClick={clear} className="pressable rounded-full px-2.5 py-1 text-[13px] font-semibold text-accent-ink hover:bg-accent/10">
            Clear all
          </button>
        }
      >
        Recent searches
      </SectionTitle>
      <div className="flex flex-col">
        {recent.slice(0, 5).map((q) => (
          <div key={q} className="group flex items-center gap-3 rounded-[14px] px-3 py-2 transition-colors duration-200 hover:bg-[var(--row-hover)]">
            <Clock3 className="size-4 text-ink-3" />
            <button onClick={() => submit(q)} className="min-w-0 flex-1 truncate text-left text-[14px]">
              {q}
            </button>
            <button onClick={() => forget(q)} aria-label={`Remove ${q}`} className="rounded-full p-1 text-ink-3 opacity-0 hover:text-ink group-hover:opacity-100">
              <X className="size-4" />
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}

const TABS: { value: SearchTab; label: string }[] = [
  { value: "all", label: "All" },
  { value: "songs", label: "Songs" },
  { value: "videos", label: "Videos" },
  { value: "artists", label: "Artists" },
  { value: "albums", label: "Albums" },
  { value: "playlists", label: "Playlists" },
];

/** All, Songs, Videos… the molten pill slides to the one picked. `others`: only the sources beside YouTube Music, when that isn't answering */
function SearchTabs({ others }: { others?: boolean }) {
  const tab = useSearch((s) => s.tab);
  const setTab = useSearch((s) => s.setTab);
  const { audius, radio } = useSettings((s) => s.sources);
  const tabs = [...(others ? TABS.slice(0, 1) : TABS), ...(audius ? [{ value: "audius" as const, label: "Audius" }] : []), ...(radio ? [{ value: "radio" as const, label: "Radio" }] : [])];
  return (
    <div role="tablist" aria-label="Kinds of results" className="mb-7 flex flex-wrap gap-2">
      {tabs.map((t) => (
        <button
          key={t.value}
          role="tab"
          aria-selected={tab === t.value}
          onClick={() => setTab(t.value)}
          className={cn(
            "pressable relative h-8 rounded-full px-4 text-[13px] font-semibold transition-[color,filter] duration-200",
            tab === t.value ? "text-on-lava" : "glass-control text-ink hover:brightness-125",
          )}
        >
          {tab === t.value && (
            <motion.span
              layoutId="search-tab"
              transition={{ type: "spring", stiffness: 520, damping: 40 }}
              className="absolute inset-0 rounded-full molten"
            />
          )}
          <span className="relative">{t.label}</span>
        </button>
      ))}
    </div>
  );
}

/** the page scrolls in a column of its own; a new search starts at its top */
const toTop = (from: Element) => from.closest(".overflow-y-auto")?.scrollTo({ top: 0, behavior: "smooth" });

/** "Showing results for…" when YouTube Music corrected the spelling, "Did you mean…?" when it only suggests one */
function Correction({ results }: { results: SearchResults }) {
  const submit = useSearch((s) => s.submit);
  if (results.showingFor) {
    return (
      <p className="-mt-2 mb-6 text-[14px] text-ink-2">
        Showing results for <span className="font-semibold text-ink">{results.showingFor}</span>
      </p>
    );
  }
  if (!results.didYouMean) return null;
  const meant = results.didYouMean;
  return (
    <p className="-mt-2 mb-6 text-[14px] text-ink-2">
      Did you mean{" "}
      <button
        onClick={(e) => {
          submit(meant);
          toTop(e.currentTarget);
        }}
        className="font-semibold text-accent-ink underline-offset-2 hover:underline"
      >
        {meant}
      </button>
      ?
    </p>
  );
}

/** other searches to try, as chips; picking one searches it */
function RelatedSearches({ queries, title = "Related searches", centered, className }: { queries: string[]; title?: string; centered?: boolean; className?: string }) {
  const submit = useSearch((s) => s.submit);
  if (queries.length === 0) return null;
  return (
    <section aria-label={title} className={className}>
      {title && <h2 className={cn("mb-3 font-display text-[17px] font-bold tracking-[-0.02em]", centered && "text-center")}>{title}</h2>}
      <div className={cn("flex flex-wrap gap-2", centered && "justify-center")}>
        {queries.map((q, i) => (
          <motion.button
            key={q}
            initial={{ opacity: 0, y: 6, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            whileTap={{ scale: 0.95 }}
            transition={{ ...SPRING, delay: i * 0.035 }}
            onClick={(e) => {
              submit(q);
              toTop(e.currentTarget);
            }}
            className="glass-control inline-flex h-9 max-w-full items-center gap-2 rounded-full pl-3.5 pr-4 text-[13.5px] font-medium text-ink transition-[filter] hover:brightness-125"
          >
            <Search className="size-3.5 shrink-0 text-ink-3" strokeWidth={2.4} />
            <span className="truncate">{q}</span>
          </motion.button>
        ))}
      </div>
    </section>
  );
}

function ShowMore({ what }: { what: "songs" | "videos" }) {
  const loadMore = useSearch((s) => s.loadMore);
  const loadingMore = useSearch((s) => s.loadingMore);
  return (
    <div className="mt-4 flex justify-center">
      <button
        onClick={() => void loadMore(what)}
        disabled={loadingMore}
        className="glass-control pressable inline-flex h-9 items-center gap-2 rounded-full px-5 text-[13px] font-semibold text-ink hover:brightness-125 disabled:opacity-70"
      >
        {loadingMore && <LoaderCircle className="size-4 animate-spin" />}
        {loadingMore ? `Loading more ${what}` : `Show more ${what}`}
      </button>
    </div>
  );
}

/** a tab with nothing on it still offers somewhere to go */
function NothingHere({ what, results }: { what: string; results: SearchResults }) {
  return (
    <div className="py-10">
      <p className="mb-6 text-[14px] text-ink-2">
        No {what} for "{results.showingFor ?? results.query}".
      </p>
      <RelatedSearches queries={results.related} title="Try searching for" />
    </div>
  );
}

function CardsSkeleton() {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(172px,1fr))] gap-x-5 gap-y-6">
      {Array.from({ length: 10 }, (_, i) => (
        <div key={i}>
          <div className="skeleton aspect-square rounded-[18px]" />
          <div className="skeleton mt-3 h-3.5 w-3/4 rounded" />
          <div className="skeleton mt-2 h-3 w-1/2 rounded" />
        </div>
      ))}
    </div>
  );
}

/** the Artists, Albums and Playlists tabs, which ask YouTube Music for that kind alone */
function KindResults({ tab, results }: { tab: "artists" | "albums" | "playlists"; results: SearchResults }) {
  const kind = useSearch((s) => s.kind);
  const loading = useSearch((s) => s.kindLoading);
  const failed = useSearch((s) => s.kindError);
  const setTab = useSearch((s) => s.setTab);
  const q = results.showingFor ?? results.query;
  const current = kind && kind.tab === tab && kind.query === q ? kind.results : null;
  if (failed && !current) {
    return (
      <EmptyState
        icon={<SearchX className="size-7" />}
        title={`Couldn't load ${tab}`}
        body="Check your connection and try again."
        action={
          <button onClick={() => setTab(tab)} className="glass-control pressable rounded-full px-5 py-2.5 text-[13.5px] font-semibold text-ink hover:brightness-125">
            Try again
          </button>
        }
      />
    );
  }
  if (!current) return loading ? <CardsSkeleton /> : null;
  const list = current[tab];
  if (list.length === 0) return <NothingHere what={tab} results={results} />;
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: loading ? 0.6 : 1 }} transition={{ duration: 0.2 }}>
      <CardGrid>
        {tab === "artists" && current.artists.map((a) => <ArtistCard key={a.id} artist={a} subtitle={a.subtitle?.replace(/^Artist\s*•\s*/, "") || "Artist"} />)}
        {tab === "albums" && current.albums.map((a) => <AlbumCard key={a.id} album={a} />)}
        {tab === "playlists" && current.playlists.map((p) => <RemotePlaylistCard key={p.id} playlist={p} />)}
      </CardGrid>
    </motion.div>
  );
}

function AllResults({ results }: { results: SearchResults }) {
  const [showAllSongs, setShowAllSongs] = useState(false);
  const context = { kind: "search" as const, label: `"${results.query}"` };

  // with a top result, the first four songs sit beside it and the rest come after albums;
  // without one, all the songs lead
  const skip = results.top ? 4 : 0;
  const moreSongs = results.tracks.length > skip && (
    <section className="mt-9 first:mt-0">
      <SectionTitle
        action={
          <div className="flex items-center gap-1">
            {/* with a top result, Refresh sits by the first songs at the top instead */}
            {!skip && <RefreshResults />}
            {results.tracks.length > skip + 10 && (
              <button onClick={() => setShowAllSongs((v) => !v)} className="pressable rounded-full px-2.5 py-1 text-[13px] font-semibold text-accent-ink hover:bg-accent/10">
                {showAllSongs ? "Show less" : "Show all"}
              </button>
            )}
          </div>
        }
      >
        {skip ? "More songs" : "Songs"}
      </SectionTitle>
      <TrackList tracks={results.tracks.slice(skip, showAllSongs ? undefined : skip + 10)} context={context} />
      {results.moreSongs && (showAllSongs || results.tracks.length <= skip + 10) && (
        <div onClickCapture={() => setShowAllSongs(true)}>
          <ShowMore what="songs" />
        </div>
      )}
    </section>
  );

  return (
    <>
      {/* when nothing holds the words searched, other searches come first */}
      {results.noExactMatch && <RelatedSearches queries={results.related} className="mb-9" />}

      {results.top && (
        <div className="grid grid-cols-1 gap-x-6 gap-y-8 @3xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <section className="flex flex-col">
            <SectionTitle>Top result</SectionTitle>
            <TopResult results={results} />
          </section>
          <section className="min-w-0">
            <SectionTitle action={<RefreshResults />}>Songs</SectionTitle>
            <TrackList tracks={results.tracks.slice(0, 4)} context={context} showAlbum={false} />
          </section>
        </div>
      )}

      {!results.top && moreSongs}

      {results.artists.length > 0 && (
        <section className="mt-9">
          <SectionTitle>Artists</SectionTitle>
          <CardRow>{results.artists.map((a) => <ArtistCard key={a.id} artist={a} />)}</CardRow>
        </section>
      )}

      {results.albums.length > 0 && (
        <section className="mt-9">
          <SectionTitle>Albums</SectionTitle>
          <CardRow>{results.albums.map((a) => <AlbumCard key={a.id} album={a} />)}</CardRow>
        </section>
      )}

      {results.top && moreSongs}

      <FreeResults query={results.showingFor ?? results.query} />

      {results.videos.length > 0 && (
        <section className="mt-9">
          <SectionTitle>Videos and live versions</SectionTitle>
          <CardRow>
            {results.videos.slice(0, 12).map((t, i, list) => (
              <TrackCard key={t.id} track={t} list={list} index={i} context={context} />
            ))}
          </CardRow>
        </section>
      )}

      {results.playlists.length > 0 && (
        <section className="mt-9">
          <SectionTitle>Playlists</SectionTitle>
          <CardRow>{results.playlists.map((p) => <RemotePlaylistCard key={p.id} playlist={p} />)}</CardRow>
        </section>
      )}

      {!results.noExactMatch && <RelatedSearches queries={results.related} className="mt-11" />}
    </>
  );
}

export function SearchPage() {
  const query = useSearch((s) => s.query);
  const results = useSearch((s) => s.results);
  const loading = useSearch((s) => s.loading);
  const error = useSearch((s) => s.error);
  const submit = useSearch((s) => s.submit);
  const tab = useSearch((s) => s.tab);
  const free = useSearch((s) => s.free);
  // with nothing from YouTube Music, what the other sources found still shows
  const others = !loading && !!free && (free.tracks.length > 0 || free.stations.length > 0);

  const context = { kind: "search" as const, label: `"${results?.query ?? query}"` };
  const hasAnything = results && (results.tracks.length || results.albums.length || results.artists.length || results.videos.length || results.playlists.length);

  return (
    <div className="@container px-9 pb-10 pt-[84px]">
      <PageTitle title="Search" className="mb-5" />
      <div className="relative z-10 mb-7">
        <SearchBox />
      </div>
      {!query.trim() && (
        <>
          <RecentSearches />
          <FreeRows />
          <Popular />
        </>
      )}

      {query.trim() && loading && !results && <SearchSkeleton />}

      {query.trim() && error && others && (
        <>
          <p className="-mt-2 mb-6 text-[14px] text-ink-2">
            YouTube Music isn't answering right now, so these are from the other sources.{" "}
            <button onClick={() => submit()} className="font-semibold text-accent-ink underline-offset-2 hover:underline">
              Try it again
            </button>
          </p>
          <SearchTabs others />
          {tab === "audius" || tab === "radio" ? <FreeTab tab={tab} query={free.query} /> : <FreeResults query={free.query} />}
        </>
      )}

      {query.trim() && error && !others && (
        <EmptyState
          icon={<SearchX className="size-7" />}
          title="Search didn't go through"
          body={error}
          action={
            <button onClick={() => submit()} className="glass-control pressable rounded-full px-5 py-2.5 text-[13.5px] font-semibold text-ink hover:brightness-125">
              Try again
            </button>
          }
        />
      )}

      {query.trim() && results && !hasAnything && !loading && (
        <EmptyState
          icon={<SearchX className="size-7" />}
          title={`No results for "${results.query}"`}
          body={results.related.length ? "Try one of these searches instead." : "Check the spelling, or try fewer or different words."}
          action={results.related.length > 0 && <RelatedSearches queries={results.related} title="" centered />}
        />
      )}

      {query.trim() && results && hasAnything ? (
        <>
          <SearchTabs />
          <motion.div key={`${results.query}:${tab}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: loading ? 0.6 : 1, y: 0 }} transition={{ opacity: { duration: 0.2 }, y: { type: "spring", stiffness: 300, damping: 32 } }}>
            <Correction results={results} />

            {tab === "all" && <FromTheLyrics query={results.query} />}
            {tab === "all" && <AllResults results={results} />}

            {tab === "songs" &&
              (results.tracks.length === 0 ? (
                <NothingHere what="songs" results={results} />
              ) : (
                <section>
                  <SectionTitle action={<RefreshResults />}>Songs</SectionTitle>
                  <TrackList tracks={results.tracks} context={context} />
                  {results.moreSongs && <ShowMore what="songs" />}
                </section>
              ))}

            {tab === "videos" &&
              (results.videos.length === 0 ? (
                <NothingHere what="videos" results={results} />
              ) : (
                <section>
                  <SectionTitle action={<RefreshResults />}>Videos and live versions</SectionTitle>
                  <TrackList tracks={results.videos} context={context} showAlbum={false} />
                  {results.moreVideos && <ShowMore what="videos" />}
                </section>
              ))}

            {(tab === "artists" || tab === "albums" || tab === "playlists") && <KindResults tab={tab} results={results} />}
            {(tab === "audius" || tab === "radio") && <FreeTab tab={tab} query={results.showingFor ?? results.query} />}
          </motion.div>
        </>
      ) : null}
    </div>
  );
}
