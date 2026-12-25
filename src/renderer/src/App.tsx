import { useEffect, useState } from "react";
import { AnimatePresence, MotionConfig } from "motion/react";
import { Backdrop } from "@/components/Backdrop";
import { ContextMenu } from "@/components/ContextMenu";
import { FullscreenPlayer } from "@/components/FullscreenPlayer";
import { RewindStory } from "@/rewind/RewindStory";
import { connectHighlights } from "@/rewind/store";
import { Modals } from "@/components/Modals";
import { OfficialTile } from "@/components/OfficialTile";
import { PlayerBar } from "@/components/PlayerBar";
import { QueuePanel } from "@/components/QueuePanel";
import { Sheet } from "@/components/Sheet";
import { Toasts } from "@/components/Toasts";
import { TopNav } from "@/components/TopNav";
import { SeaHome } from "@/sea/SeaHome";
import { SeaStage } from "@/sea/SeaStage";
import { useShelves } from "@/sea/shelves";
import { useAtSea, useSea } from "@/sea/store";
import { useSettings } from "@/settings/store";
import { cn } from "@/lib/cn";
import { useLibrary } from "@/library/store";
import { navigate, useNav, type Route } from "@/nav/store";
import { connectMediaSession } from "@/player/mediaSession";
import { connectOutputWatch } from "@/player/outputWatch";
import { setOfficialAway } from "@/player/store";
import { connectPlayerSync } from "@/player/sync";
import { connectWaveform } from "@/player/waveform";
import { useView } from "@/ui/view";
import { connectAppearance, hasPicture } from "@/ui/appearance";
import { connectUpdates } from "@/ui/updates";
import { connectGlobalKeys, connectShortcuts } from "@/ui/shortcuts";
import { connectFlights, LiquidLayer } from "@/visuals/metal/LiquidLayer";
import { restMetal, wakeMetal } from "@/visuals/metal/painter";
import { AlbumPage } from "@/pages/AlbumPage";
import { ArtistPage } from "@/pages/ArtistPage";
import { HomePage } from "@/pages/HomePage";
import { MixPage } from "@/pages/MixPage";
import { RemotePlaylistPage } from "@/pages/RemotePlaylistPage";
import { useFeed } from "@/feed/store";
import { connectDoor, useDoor } from "@/accounts/door";
import { FirstOpen } from "@/accounts/FirstOpen";
import { useProfile } from "@/accounts/profile";
import { useAccounts } from "@/accounts/store";
import { HistoryPage, LibraryPage, LikedPage, PlaylistPage } from "@/pages/LibraryPages";
import { MomentsPage } from "@/pages/MomentsPage";
import { ImportPage } from "@/pages/ImportPage";
import { ImportReviewPage } from "@/pages/ImportReviewPage";
import { ListeningPage } from "@/pages/ListeningPage";
import { LocalFilesPage } from "@/pages/LocalFilesPage";
import { SettingsPage } from "@/pages/SettingsPage";
import { SearchPage } from "@/pages/SearchPage";
import { useImports, useLocal } from "@/imports/store";

function Page({ route }: { route: Route }) {
  switch (route.name) {
    case "home":
      return <HomePage />;
    case "search":
      return <SearchPage />;
    case "library":
      return <LibraryPage />;
    case "liked":
      return <LikedPage />;
    case "moments":
      return <MomentsPage />;
    case "history":
      return <HistoryPage />;
    case "playlist":
      return <PlaylistPage id={route.id} />;
    case "album":
      return <AlbumPage id={route.id} />;
    case "artist":
      return <ArtistPage id={route.id} />;
    case "mix":
      return <MixPage id={route.id} />;
    case "ytplaylist":
      return <RemotePlaylistPage id={route.id} />;
    case "import":
      return <ImportPage />;
    case "import-job":
      return <ImportReviewPage id={route.id} />;
    case "listening":
      return <ListeningPage />;
    case "local":
      return <LocalFilesPage />;
    case "settings":
      return <SettingsPage />;
  }
}

/**
 * false a few seconds after the window was closed to the tray, and from the start in a window built unseen to
 * play from it: then the whole page is put away and its memory let go, and the music, which doesn't live in
 * the page, plays on.
 * Showing the window again brings it straight back. A minimized window keeps its page, so it comes back
 * instantly from the taskbar.
 */
function useAwake(): boolean {
  const [awake, setAwake] = useState(true);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const apply = (inTray: boolean, atStart = false) => {
      clearTimeout(timer);
      if (!inTray) return setAwake(true);
      // built unseen to play from the tray: nothing has been on screen to keep
      if (atStart) return setAwake(false);
      timer = setTimeout(() => {
        setAwake(false);
        timer = setTimeout(() => window.encore.window.trimMemory(), 1500);
      }, HIDDEN_AFTER_MS);
    };
    void window.encore.window.getState().then((s) => apply(s.inTray, true));
    const stop = window.encore.window.onState((s) => apply(s.inTray));
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, []);
  return awake;
}

/** how long a hidden window keeps its page, so a quick close and reopen doesn't rebuild it */
const HIDDEN_AFTER_MS = 4000;

/** the sea behind everything, and Home, which is what's written over it */
function Sea({ home, inside }: { home: boolean; inside: boolean }) {
  const { shelves, isNew, refreshing, refresh } = useShelves();
  const id = useSea((s) => s.shelf);
  const shelf = shelves.find((s) => s.id === id) ?? shelves[0];
  const away = useAway();
  return (
    <>
      <SeaStage shelf={shelf} home={home && inside} />
      {home && inside && (
        <div className={away}>
          <SeaHome shelves={shelves} shelf={shelf} isNew={isNew} refreshing={refreshing} onRefresh={() => void refresh()} />
        </div>
      )}
    </>
  );
}

/** how the app makes way for the full-screen player: it fades, and once that's over it isn't drawn at all */
function useAway(): string {
  const fullscreen = useView((s) => s.fullscreen);
  const covered = useView((s) => s.covered);
  return cn("pointer-events-none absolute inset-0 transition-opacity duration-150", fullscreen && "opacity-0", covered && "invisible");
}

export default function App() {
  const route = useNav((s) => s.route);
  const index = useNav((s) => s.index);
  const awake = useAwake();
  const away = useAway();
  const picture = useSettings(hasPicture);
  const atSea = useAtSea();
  const home = atSea && route.name === "home";
  const inside = useDoor((s) => s.door === "shut");
  const welcome = useDoor((s) => s.door === "open");
  const arriving = useDoor((s) => s.arriving);

  useEffect(() => {
    useLibrary.getState().init();
    useImports.getState().init();
    useLocal.getState().init();
    useFeed.getState().init();
    useAccounts.getState().init();
    useProfile.getState().init();
    const stopDoor = connectDoor();
    const stopAppearance = connectAppearance();
    const stopUpdates = connectUpdates();
    const stopSync = connectPlayerSync();
    const stopMedia = connectMediaSession();
    const stopOutputWatch = connectOutputWatch();
    const stopWaveform = connectWaveform();
    const stopHighlights = connectHighlights();
    const stopShortcuts = connectShortcuts();
    const stopGlobalKeys = connectGlobalKeys();
    const stopFlights = connectFlights();
    const stopAway = window.encore.window.onState((s) => setOfficialAway("window", s.minimized || s.inTray));
    const stopMini = window.encore.mini.onVisible((miniOpen) => useView.setState({ miniOpen }));
    // a new-release notification was clicked
    const stopReleases = window.encore.feed.onOpenAlbum((albumId) => {
      useView.getState().closeFullscreen();
      navigate(albumId ? { name: "album", id: albumId } : { name: "home" });
    });
    return () => {
      stopDoor();
      stopAppearance();
      stopUpdates();
      stopSync();
      stopMedia();
      stopOutputWatch();
      stopWaveform();
      stopHighlights();
      stopShortcuts();
      stopGlobalKeys();
      stopFlights();
      stopAway();
      stopMini();
      stopReleases();
    };
  }, []);

  // the liquid metal's share of the GPU goes with the page
  useEffect(() => (awake ? wakeMetal() : restMetal()), [awake]);

  // closed to the tray: nothing on screen to keep; the music plays on without it
  if (!awake) return <div className="h-full" />;

  return (
    <MotionConfig reducedMotion="user">
      <div data-arriving={arriving || undefined} className="relative h-full overflow-hidden text-ink">
        {(!atSea || picture) && <Backdrop />}
        {atSea && <Sea home={home} inside={inside} />}
        {/* Menus, dialogs and messages stay outside what makes way for the full-screen player, as they show over it. */}
        {inside && (
          <>
            <div className={away}>
              {!home && (
                <Sheet page={`${index}:${JSON.stringify(route)}`}>
                  <Page route={route} />
                </Sheet>
              )}
              <TopNav />
              <QueuePanel />
            </div>
            <FullscreenPlayer />
            <PlayerBar />
            <OfficialTile />
          </>
        )}
        <AnimatePresence>{welcome && <FirstOpen key="welcome" />}</AnimatePresence>
        <RewindStory />
        <ContextMenu />
        <Modals />
        <Toasts />
        <LiquidLayer />
      </div>
    </MotionConfig>
  );
}
