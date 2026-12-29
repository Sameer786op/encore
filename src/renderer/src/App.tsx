import { useEffect, useState } from "react";
import { AnimatePresence, MotionConfig } from "motion/react";
import { Backdrop } from "@/components/Backdrop";
import { ContextMenu } from "@/components/ContextMenu";
import { FullscreenPlayer } from "@/components/FullscreenPlayer";
import { RewindStory } from "@/rewind/RewindStory";
import { connectHighlights } from "@/rewind/store";
import { Modals } from "@/components/Modals";
import { PlayerBar } from "@/components/PlayerBar";
import { QueuePanel } from "@/components/QueuePanel";
import { Page as PageFrame } from "@/components/Page";
import { Toasts } from "@/components/Toasts";
import { TopNav } from "@/components/TopNav";
import { SeaStage } from "@/sea/SeaStage";
import { useAtSea } from "@/sea/store";
import { useSettings } from "@/settings/store";
import { cn } from "@/lib/cn";
import { useLibrary } from "@/library/store";
import { navigate, useNav, type Route } from "@/nav/store";
import { connectMediaSession } from "@/player/mediaSession";
import { connectOutputWatch } from "@/player/outputWatch";
import { connectPlayerSync } from "@/player/sync";
import { connectWaveform } from "@/player/waveform";
import { useView } from "@/ui/view";
import { connectAppearance, hasPicture } from "@/ui/appearance";
import { connectUpdates } from "@/ui/updates";
import { connectGlobalKeys, connectShortcuts } from "@/ui/shortcuts";
import { connectFlights, LiquidLayer } from "@/visuals/liquid/LiquidLayer";
import { restLiquid, wakeLiquid } from "@/visuals/liquid/painter";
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
import { AudiusPage } from "@/pages/AudiusPage";
import { MoodSongsPage, MoodsPage } from "@/pages/MoodPages";
import { RadioPage } from "@/pages/RadioPage";
import { connectStations } from "@/stations/store";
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
    case "moods":
      return <MoodsPage />;
    case "mood-songs":
      return <MoodSongsPage id={route.id} />;
    case "audius":
      return <AudiusPage />;
    case "radio":
      return <RadioPage />;
    case "settings":
      return <SettingsPage section={route.section} />;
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
    const stopStations = connectStations();
    const stopSync = connectPlayerSync();
    const stopMedia = connectMediaSession();
    const stopOutputWatch = connectOutputWatch();
    const stopWaveform = connectWaveform();
    const stopHighlights = connectHighlights();
    const stopShortcuts = connectShortcuts();
    const stopGlobalKeys = connectGlobalKeys();
    const stopFlights = connectFlights();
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
      stopStations();
      stopSync();
      stopMedia();
      stopOutputWatch();
      stopWaveform();
      stopHighlights();
      stopShortcuts();
      stopGlobalKeys();
      stopFlights();
      stopMini();
      stopReleases();
    };
  }, []);

  // the lava's share of the GPU goes with the page
  useEffect(() => (awake ? wakeLiquid() : restLiquid()), [awake]);

  // closed to the tray: nothing on screen to keep; the music plays on without it
  if (!awake) return <div className="h-full" />;

  return (
    <MotionConfig reducedMotion="user">
      <div data-arriving={arriving || undefined} className="relative h-full overflow-hidden text-ink">
        {(!atSea || picture) && <Backdrop />}
        {atSea && <SeaStage />}
        {/* Menus, dialogs and messages stay outside what makes way for the full-screen player, as they show over it. */}
        {inside && (
          <>
            <div className={away}>
              {/* going from one part of Settings to the next changes only that part */}
              <PageFrame page={route.name === "settings" ? "settings" : `${index}:${JSON.stringify(route)}`}>
                <Page route={route} />
              </PageFrame>
              <TopNav />
              <QueuePanel />
            </div>
            <FullscreenPlayer />
            <PlayerBar />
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
