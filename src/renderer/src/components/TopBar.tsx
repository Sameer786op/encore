import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { Clock3, Play, Search, X } from "lucide-react";
import type { SearchSuggestions, SuggestedItem } from "@shared/types";
import { navigate } from "@/nav/store";
import { usePlayer } from "@/player/store";
import { useSearch } from "@/search/store";
import { useSettings } from "@/settings/store";
import { comboParts, keysFor } from "@/ui/shortcuts";
import { useView } from "@/ui/view";
import { cn } from "@/lib/cn";
import { Artwork } from "./Artwork";

// The search box at the top of Search, with what you might mean under it as you type.

export const SEARCH_INPUT_ID = "encore-search";

/** to Search, with the box ready to type in; what was searched for last is picked, so typing starts a new search */
export function goSearch(): void {
  // at once, not with the next frame: the first letters typed right after would be taken for shortcuts
  flushSync(() => {
    useView.getState().closeFullscreen();
    navigate({ name: "search" });
  });
  const input = document.getElementById(SEARCH_INPUT_ID) as HTMLInputElement | null;
  input?.focus();
  input?.select();
}

type Option = { type: "query"; value: string } | { type: "item"; item: SuggestedItem };

const NO_SUGGESTIONS: SearchSuggestions = { queries: [], items: [] };

function itemTitle(item: SuggestedItem): string {
  return item.kind === "track" ? item.track.title : item.kind === "artist" ? item.artist.name : item.kind === "album" ? item.album.title : item.playlist.title;
}

function itemArtwork(item: SuggestedItem): string | undefined {
  return item.kind === "track" ? item.track.artwork : item.kind === "artist" ? item.artist.artwork : item.kind === "album" ? item.album.artwork : item.playlist.artwork;
}

const optionKey = (o: Option) => (o.type === "query" ? `q:${o.value}` : `${o.item.kind}:${itemTitle(o.item)}:${itemArtwork(o.item) ?? ""}`);

export function SearchBox() {
  const query = useSearch((s) => s.query);
  const recent = useSearch((s) => s.recent);
  const setQuery = useSearch((s) => s.setQuery);
  const submit = useSearch((s) => s.submit);
  const input = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  // focused for you (the place's name, the shortcut): the list waits until you type, click into the box or
  // press ↓, so it doesn't cover what's under it
  const [quiet, setQuiet] = useState(false);
  const pointerFocus = useRef(false);
  const [suggestions, setSuggestions] = useState<SearchSuggestions>(NO_SUGGESTIONS);
  const [highlight, setHighlight] = useState(-1);
  const searchKeys = keysFor(useSettings((s) => s.shortcuts)).search[0];

  // fetch suggestions as the user types
  useEffect(() => {
    const q = query.trim();
    if (!q || !focused || quiet) return setSuggestions(NO_SUGGESTIONS);
    let cancelled = false;
    const timer = setTimeout(() => {
      window.encore.catalog
        .suggestions(q)
        .then((found) => !cancelled && setSuggestions(found))
        .catch(() => undefined);
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, focused, quiet]);

  // searches YouTube Music suggests, then songs, artists, albums and playlists to open right away
  const options: Option[] = query.trim()
    ? [...suggestions.queries.map((value) => ({ type: "query" as const, value })), ...suggestions.items.map((item) => ({ type: "item" as const, item }))]
    : recent.slice(0, 6).map((value) => ({ type: "query" as const, value }));
  const open = focused && !quiet && options.length > 0;
  const firstItem = options.findIndex((o) => o.type === "item");
  useEffect(() => setHighlight(-1), [query, focused]);

  const close = () => {
    setFocused(false);
    input.current?.blur();
  };

  const choose = (option: Option) => {
    if (option.type === "query") {
      submit(option.value);
      return close();
    }
    // the search stays behind, for going back to it
    if (query.trim()) submit(query);
    const item = option.item;
    if (item.kind === "track") usePlayer.getState().playTracks([item.track], 0, { kind: "search", label: `"${query.trim()}"` });
    else if (item.kind === "artist") navigate({ name: "artist", id: item.artist.id });
    else if (item.kind === "album") navigate({ name: "album", id: item.album.id });
    else navigate({ name: "ytplaylist", id: item.playlist.id });
    close();
  };

  return (
    <div className="relative">
      <div className={cn("flex h-[54px] items-center gap-3 rounded-full bg-ink/10 px-5 transition-shadow duration-200", focused && "shadow-[0_0_0_2px_var(--color-ink)]")}>
        <Search className="size-5 shrink-0 text-ink-2" strokeWidth={2.3} />
        <input
          id={SEARCH_INPUT_ID}
          ref={input}
          value={query}
          aria-label="Search"
          placeholder="Songs, artists or a line from the lyrics"
          spellCheck={false}
          onMouseDown={() => {
            pointerFocus.current = true;
            setQuiet(false);
          }}
          onFocus={(e) => {
            const forYou = !pointerFocus.current;
            setQuiet(forYou);
            // typing then starts a new search, as after Ctrl+K, rather than adding to the start of the old one
            if (forYou) e.currentTarget.select();
            pointerFocus.current = false;
            setFocused(true);
          }}
          onBlur={() => {
            pointerFocus.current = false;
            setTimeout(() => setFocused(false), 120);
          }}
          onChange={(e) => {
            setQuiet(false);
            setQuery(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" && quiet) {
              e.preventDefault();
              setQuiet(false);
            } else if (e.key === "ArrowDown" && open) {
              e.preventDefault();
              setHighlight((h) => Math.min(options.length - 1, h + 1));
            } else if (e.key === "ArrowUp" && open) {
              e.preventDefault();
              setHighlight((h) => Math.max(-1, h - 1));
            } else if (e.key === "Enter") {
              choose(highlight >= 0 ? options[highlight] : { type: "query", value: query });
            } else if (e.key === "Escape") {
              input.current?.blur();
            }
          }}
          className="h-full min-w-0 flex-1 truncate bg-transparent text-[17px] font-semibold text-ink outline-none placeholder:text-ink-3"
        />
        {query && (
          <button
            onClick={() => {
              setQuery("");
              input.current?.focus();
            }}
            aria-label="Clear search"
            className="rounded-full p-0.5 text-ink-3 hover:text-ink"
          >
            <X className="size-5" />
          </button>
        )}
        {searchKeys && <kbd className={cn("rounded-md bg-white/[0.08] px-2 py-0.5 font-sans text-[12px] text-ink-3", (focused || query) && "hidden")}>{comboParts(searchKeys).join(" ")}</kbd>}
      </div>
      <AnimatePresence>
        {open && (
          <motion.ul
            role="listbox"
            initial={{ opacity: 0, y: -6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.98, transition: { duration: 0.12 } }}
            transition={{ type: "spring", stiffness: 520, damping: 36 }}
            style={{ transformOrigin: "top center" }}
            className="glass-menu absolute inset-x-0 top-[62px] z-30 max-w-[640px] overflow-hidden rounded-[22px] p-2"
          >
            {!query.trim() && <li className="px-3 pb-1 pt-1.5 text-[11.5px] font-semibold text-ink-3">Recent searches</li>}
            {options.map((option, i) => (
              <li key={optionKey(option)} role="option" aria-selected={i === highlight}>
                {i === firstItem && i > 0 && <div aria-hidden className="mx-3 my-1.5 h-px bg-white/[0.08]" />}
                <button
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(option)}
                  onMouseEnter={() => setHighlight(i)}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-[11px] text-left text-[13.5px] transition-colors duration-100",
                    option.type === "query" ? "px-3 py-[7px]" : "px-2 py-1.5",
                    i === highlight ? "bg-white/[0.1] text-ink" : "text-ink-2",
                  )}
                >
                  {option.type === "query" ? (
                    <>
                      {query.trim() ? <Search className="size-4 shrink-0 text-ink-3" /> : <Clock3 className="size-4 shrink-0 text-ink-3" />}
                      <span className="truncate">{option.value}</span>
                    </>
                  ) : (
                    <>
                      <span className="relative shrink-0">
                        <Artwork src={itemArtwork(option.item)} className={cn("size-10", option.item.kind === "artist" ? "rounded-full" : "rounded-[7px]")} />
                        {option.item.kind === "track" && (
                          <span className={cn("absolute inset-0 grid place-items-center rounded-[7px] bg-black/45 text-white transition-opacity duration-150", i === highlight ? "opacity-100" : "opacity-0")}>
                            <Play className="ml-px size-4" fill="currentColor" strokeWidth={0} />
                          </span>
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-ink">{itemTitle(option.item)}</span>
                        <span className="block truncate text-[12px] text-ink-3">{option.item.subtitle}</span>
                      </span>
                    </>
                  )}
                </button>
              </li>
            ))}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}
