import { useCallback, useEffect, useRef, useState } from "react";
import type { HomeSection } from "@shared/types";
import { toast } from "@/ui/toast";

// What's new and popular on YouTube Music: its home page, new releases,
// trending songs and charts. Looked at again every 10 minutes so the latest
// songs turn up without a restart.
const HOME_FRESH_MS = 10 * 60_000;
let homeFeed: { sections: Promise<HomeSection[]>; at: number } | null = null;

function loadHomeFeed(force = false): Promise<HomeSection[]> {
  if (!homeFeed || force || Date.now() - homeFeed.at >= HOME_FRESH_MS) {
    const entry = { sections: window.encore.catalog.home(), at: Date.now() };
    // a failed load is tried again next time instead of being kept
    entry.sections.catch(() => homeFeed === entry && (homeFeed = null));
    homeFeed = entry;
  }
  return homeFeed.sections;
}

export function useHomeFeed() {
  const [sections, setSections] = useState<HomeSection[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const alive = useRef(false);
  // a refresh that fails keeps what's already on screen; says whether it worked
  const load = useCallback(
    (force = false) =>
      loadHomeFeed(force).then(
        (s) => {
          if (alive.current) setSections(s);
          return true;
        },
        () => {
          if (alive.current) setFailed(true);
          return false;
        },
      ),
    [],
  );
  useEffect(() => {
    alive.current = true;
    void load();
    const timer = setInterval(() => !document.hidden && void load(true), HOME_FRESH_MS);
    // coming back to the window after a while
    const onVisible = () => !document.hidden && void load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive.current = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  /** ask YouTube Music for what's new right now, instead of waiting for the next 10-minute look */
  const refresh = useCallback(async () => {
    setRefreshing(true);
    // your artists' new releases arrive in the background, as "New releases for you" and a notification
    void window.encore.feed.checkReleases().catch(() => undefined);
    const ok = await load(true);
    if (!alive.current) return;
    setRefreshing(false);
    if (ok) toast("Home has the newest songs from YouTube Music");
    else toast("Couldn't reach YouTube Music. Check your connection and try again.", { kind: "error" });
  }, [load]);

  return { sections, failed, refreshing, refresh };
}
