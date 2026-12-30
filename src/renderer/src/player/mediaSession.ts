import { artistNames } from "@/lib/format";
import { useSettings } from "@/settings/store";
import { asHeard, useStations } from "@/stations/store";
import { usePlayer } from "./store";
import { currentItem } from "./queue";

// Feeds the Windows media overlay (and the keyboard's media keys) through the
// browser Media Session API, which Electron forwards to the OS.

export function connectMediaSession(): () => void {
  if (!("mediaSession" in navigator)) return () => undefined;
  const session = navigator.mediaSession;
  const player = () => usePlayer.getState();

  const isOn = () => player().status === "playing" || player().status === "loading";
  // each does what it says and nothing else: headphones say "play" again when they connect, and that used to stop the music
  session.setActionHandler("play", () => !isOn() && player().togglePlay());
  session.setActionHandler("pause", () => isOn() && player().togglePlay());
  session.setActionHandler("previoustrack", () => player().previous());
  session.setActionHandler("nexttrack", () => player().next());
  session.setActionHandler("seekto", (details) => {
    if (details.seekTime !== undefined) player().seek(details.seekTime);
  });
  session.setActionHandler("seekbackward", (details) => player().seek(player().position - (details.seekOffset ?? 10)));
  session.setActionHandler("seekforward", (details) => player().seek(player().position + (details.seekOffset ?? 10)));

  let lastTrackId = "";
  let lastPositionUpdate = 0;

  const update = () => {
    const state = player();
    const item = currentItem(state.queue)?.track ?? null;
    const track = item && asHeard(item, useStations.getState().now);
    const key = track ? `${track.id} ${track.title}` : "";
    if (key !== lastTrackId) {
      lastTrackId = key;
      // a station has no length: the last song's mustn't stay
      if (track && state.duration <= 0) session.setPositionState();
      session.metadata = track
        ? new MediaMetadata({
            title: track.title,
            artist: artistNames(track.artists),
            album: track.album?.title ?? "",
            artwork: track.artwork ? [{ src: track.artwork, sizes: "544x544" }] : [],
          })
        : null;
    }
    session.playbackState = state.status === "playing" || state.status === "loading" ? "playing" : track ? "paused" : "none";
    // the OS only needs an occasional position sync
    const now = Date.now();
    if (track && state.duration > 0 && now - lastPositionUpdate > 1000) {
      lastPositionUpdate = now;
      try {
        session.setPositionState({ duration: state.duration, position: Math.min(state.position, state.duration), playbackRate: useSettings.getState().sound.speed });
      } catch {
        // position briefly past duration while switching songs
      }
    }
  };

  update();
  const stopPlayer = usePlayer.subscribe(update);
  const stopStations = useStations.subscribe(update);
  return () => {
    stopPlayer();
    stopStations();
  };
}
