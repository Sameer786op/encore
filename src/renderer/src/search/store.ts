import { create } from "zustand";
import type { LyricMatch, SearchKind, SearchKindResults, SearchResults, SearchTab, Station, Track } from "@shared/types";
import { AUDIUS_PAGE } from "@shared/sources";
import { useSettings } from "@/settings/store";
import { toast } from "@/ui/toast";

const RECENT_KEY = "encore.recentSearches";
const DEBOUNCE_MS = 300;

/** what the free sources beside YouTube Music have for a search */
export interface FreeFound {
  query: string;
  /** songs on Audius, whether it has more, and how many of its answers were looked through for them */
  tracks: Track[];
  more: boolean;
  looked: number;
  stations: Station[];
}

interface SearchStore {
  query: string;
  results: SearchResults | null;
  loading: boolean;
  /** the next page of songs or videos is on its way */
  loadingMore: boolean;
  error: string | null;
  recent: string[];
  tab: SearchTab;
  /** the artists, albums or playlists on their tab, for the search on screen */
  kind: { query: string; tab: SearchKind; results: SearchKindResults } | null;
  kindLoading: boolean;
  kindError: boolean;
  /** songs whose lyrics hold the words searched, for a search that reads like a remembered line */
  lyrics: { query: string; matches: LyricMatch[] } | null;
  lyricsLoading: boolean;
  /** songs on Audius and radio stations; they come after YouTube Music's results and never hold them up */
  free: FreeFound | null;
  freeLoading: boolean;
  setQuery(query: string): void;
  /** search right away, e.g. on Enter */
  submit(query?: string): void;
  /** ask YouTube Music again for the search on screen, skipping what was kept from earlier */
  refresh(): void;
  setTab(tab: SearchTab): void;
  forgetRecent(query: string): void;
  clearRecent(): void;
  /** add the next page of songs or videos to the results */
  loadMore(what?: "songs" | "videos"): Promise<void>;
  /** and the next page of songs on Audius */
  loadMoreFree(): Promise<void>;
}

function loadRecent(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((x) => typeof x === "string").slice(0, 12) : [];
  } catch {
    return [];
  }
}

function saveRecent(list: string[]): void {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    // not important enough to report
  }
}

// the same search within 10 minutes is instant; after that YouTube Music is asked again, for anything new
const FRESH_MS = 10 * 60_000;
const cache = new Map<string, { results: SearchResults; at: number }>();
const kindCache = new Map<string, { results: SearchKindResults; at: number }>();
function fresh<T>(map: Map<string, { results: T; at: number }>, key: string): T | undefined {
  const hit = map.get(key);
  return hit && Date.now() - hit.at < FRESH_MS ? hit.results : undefined;
}
function keep<T>(map: Map<string, { results: T; at: number }>, key: string, results: T): void {
  map.delete(key);
  map.set(key, { results, at: Date.now() });
  if (map.size > 40) map.delete(map.keys().next().value!);
}
const lyricCache = new Map<string, { results: LyricMatch[]; at: number }>();
const freeCache = new Map<string, { results: FreeFound; at: number }>();
const isKind = (tab: SearchTab): tab is SearchKind => tab === "artists" || tab === "albums" || tab === "playlists";
/** four words or more read like a line of a song (the main process decides the same way) */
const readsLikeLyrics = (q: string) => q.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length >= 4;
let timer: ReturnType<typeof setTimeout> | undefined;
let latest = 0;
let latestKind = 0;
let latestLyrics = 0;
let latestFree = 0;

export const useSearch = create<SearchStore>((set, get) => {
  async function run(query: string): Promise<void> {
    const q = query.trim();
    if (!q) return set({ results: null, loading: false, error: null });
    const key = q.toLowerCase();
    const hit = fresh(cache, key);
    if (hit) {
      set({ results: hit, loading: false, error: null });
      void loadLyrics(q);
      void loadFree(hit.showingFor ?? q);
      return loadKind();
    }
    const ticket = ++latest;
    set({ loading: true, error: null });
    try {
      const results = await window.encore.catalog.search(q);
      keep(cache, key, results);
      if (ticket !== latest) return;
      set({ results, loading: false });
      void loadKind();
      // only once the results are in, so a line still being typed isn't read for at every pause
      void loadLyrics(q);
      void loadFree(results.showingFor ?? q);
    } catch {
      if (ticket !== latest) return;
      set({ loading: false, results: null, error: "YouTube Music isn't answering right now. Check your connection, or try again in a few minutes." });
      // the others may well answer
      void loadFree(q);
    }
  }

  /** what Audius and the radio stations have for it, if they're wanted in Search */
  async function loadFree(q: string): Promise<void> {
    const { audius, radio } = useSettings.getState().sources;
    const ticket = ++latestFree;
    if (!audius && !radio) return set({ free: null, freeLoading: false });
    const key = `${q.toLowerCase()} ${audius} ${radio}`;
    const hit = fresh(freeCache, key);
    if (hit) return set({ free: hit, freeLoading: false });
    if (get().free?.query.toLowerCase() !== q.toLowerCase()) set({ free: null });
    set({ freeLoading: true });
    const [songs, stations] = await Promise.all([
      audius ? window.encore.audius.search(q).catch(() => null) : { tracks: [], more: false },
      radio ? window.encore.stations.search(q).catch(() => null) : [],
    ]);
    // neither answered: nothing to say, rather than that there's nothing
    const found: FreeFound | null = songs || stations ? { query: q, tracks: songs?.tracks ?? [], more: songs?.more ?? false, looked: AUDIUS_PAGE, stations: stations ?? [] } : null;
    if (found && songs && stations) keep(freeCache, key, found);
    if (ticket === latestFree) set({ free: found, freeLoading: false });
  }

  /** the open tab's artists, albums or playlists, for the spelling the results are for */
  async function loadKind(): Promise<void> {
    const { tab, results } = get();
    if (!isKind(tab) || !results) return;
    const q = (results.showingFor ?? results.query).trim();
    const key = `${tab}:${q.toLowerCase()}`;
    const hit = fresh(kindCache, key);
    if (hit) return set({ kind: { query: q, tab, results: hit }, kindLoading: false, kindError: false });
    const ticket = ++latestKind;
    set({ kindLoading: true, kindError: false });
    try {
      const found = await window.encore.catalog.searchKind(q, tab);
      keep(kindCache, key, found);
      if (ticket === latestKind) set({ kind: { query: q, tab, results: found }, kindLoading: false });
    } catch {
      if (ticket === latestKind) set({ kindLoading: false, kindError: true });
    }
  }

  /** songs whose lyrics hold the words, read after the results so they never hold the results up */
  async function loadLyrics(q: string): Promise<void> {
    const ticket = ++latestLyrics;
    if (!readsLikeLyrics(q)) return set({ lyrics: null, lyricsLoading: false });
    const key = q.toLowerCase();
    const hit = fresh(lyricCache, key);
    if (hit) return set({ lyrics: { query: q, matches: hit }, lyricsLoading: false });
    if (get().lyrics?.query.toLowerCase() !== key) set({ lyrics: null });
    set({ lyricsLoading: true });
    try {
      const matches = await window.encore.lyrics.search(q);
      keep(lyricCache, key, matches);
      if (ticket === latestLyrics) set({ lyrics: { query: q, matches }, lyricsLoading: false });
    } catch {
      // the results are there either way; lyric matches are extra
      if (ticket === latestLyrics) set({ lyricsLoading: false });
    }
  }

  // a source turned on or off in Settings shows in the search that's still there
  useSettings.subscribe((s, before) => {
    if (s.sources === before.sources) return;
    const { tab, results, query } = get();
    if ((tab === "audius" && !s.sources.audius) || (tab === "radio" && !s.sources.radio)) set({ tab: "all" });
    if (query.trim()) void loadFree(results?.showingFor ?? results?.query ?? query.trim());
  });

  function remember(query: string): void {
    const q = query.trim();
    if (!q) return;
    const recent = [q, ...get().recent.filter((r) => r.toLowerCase() !== q.toLowerCase())].slice(0, 12);
    set({ recent });
    saveRecent(recent);
  }

  return {
    query: "",
    results: null,
    loading: false,
    loadingMore: false,
    error: null,
    recent: loadRecent(),
    tab: "all",
    kind: null,
    kindLoading: false,
    kindError: false,
    lyrics: null,
    lyricsLoading: false,
    free: null,
    freeLoading: false,
    setQuery(query) {
      set({ query });
      clearTimeout(timer);
      if (!query.trim()) {
        latest++;
        latestLyrics++;
        latestFree++;
        // a new search starts on All
        set({ results: null, loading: false, error: null, tab: "all", lyrics: null, lyricsLoading: false, free: null, freeLoading: false });
        return;
      }
      set({ loading: !fresh(cache, query.trim().toLowerCase()) });
      timer = setTimeout(() => void run(query), DEBOUNCE_MS);
    },
    submit(query) {
      const q = query ?? get().query;
      if (query !== undefined) set({ query });
      clearTimeout(timer);
      remember(q);
      void run(q);
    },
    refresh() {
      const { results, query, tab } = get();
      const q = results?.query ?? query;
      if (!q.trim()) return;
      clearTimeout(timer);
      cache.delete(q.trim().toLowerCase());
      lyricCache.delete(q.trim().toLowerCase());
      freeCache.clear();
      if (isKind(tab)) kindCache.delete(`${tab}:${(results?.showingFor ?? q).trim().toLowerCase()}`);
      void run(q);
    },
    setTab(tab) {
      set({ tab });
      void loadKind();
    },
    forgetRecent(query) {
      const recent = get().recent.filter((r) => r !== query);
      set({ recent });
      saveRecent(recent);
    },
    clearRecent() {
      set({ recent: [] });
      saveRecent([]);
    },
    async loadMore(what = "songs") {
      const { results, loadingMore } = get();
      const token = what === "songs" ? results?.moreSongs : results?.moreVideos;
      if (!results || !token || loadingMore) return;
      set({ loadingMore: true });
      try {
        const page = await window.encore.catalog.searchMore(token);
        const current = get().results;
        // a different search was made meanwhile
        if (!current || current.query !== results.query) return;
        const list = what === "songs" ? current.tracks : current.videos;
        const seen = new Set(list.map((t) => t.id));
        const added = [...list, ...page.tracks.filter((t) => !seen.has(t.id))];
        const next = what === "songs" ? { ...current, tracks: added, moreSongs: page.more } : { ...current, videos: added, moreVideos: page.more };
        const entry = cache.get(next.query.toLowerCase());
        if (entry) entry.results = next;
        set({ results: next });
      } catch {
        toast(`Couldn't load more ${what}. Try the search again.`, { kind: "error" });
      } finally {
        set({ loadingMore: false });
      }
    },
    async loadMoreFree() {
      const { free, loadingMore } = get();
      if (!free?.more || loadingMore) return;
      set({ loadingMore: true });
      try {
        const page = await window.encore.audius.search(free.query, free.looked);
        const current = get().free;
        if (!current || current.query !== free.query) return;
        const seen = new Set(current.tracks.map((t) => t.id));
        const added = page.tracks.filter((t) => !seen.has(t.id));
        set({ free: { ...current, tracks: [...current.tracks, ...added], more: page.more, looked: current.looked + AUDIUS_PAGE } });
      } catch {
        toast("Couldn't load more songs from Audius", { kind: "error" });
      } finally {
        set({ loadingMore: false });
      }
    },
  };
});
