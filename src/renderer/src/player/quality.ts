import { useEffect, useState } from "react";
import { isLive, type StreamQuality, type Track } from "@shared/types";
import { useSettings } from "@/settings/store";
import { useStations } from "@/stations/store";
import { knownLoudness, measureLoudness } from "./loudness";
import { currentItem } from "./queue";
import { usePlayer } from "./store";

// What the song that's playing really plays at, read from its stream or its file. YouTube Music gives everyone without
// Premium the same top format, Opus at about 130-160 kbps, and with a connected account that has Premium Opus or AAC at
// about 256 kbps. Audius sends every song as MP3 at 320 kbps, a radio station what it broadcasts, and your own files play as
// they are.

const asked = new Map<string, Promise<StreamQuality | null>>();
/** the song that was playing when another quality was chosen: it plays on as it was, but not the next time */
let before: string | null = null;
useSettings.subscribe((s, old) => {
  if (s.youtubeQuality === old.youtubeQuality) return;
  before = currentItem(usePlayer.getState().queue)?.track.id ?? null;
  for (const id of asked.keys()) if (id !== before) asked.delete(id);
});

function qualityOf(trackId: string): Promise<StreamQuality | null> {
  if (before && before !== trackId) {
    asked.delete(before);
    before = null;
  }
  let pending = asked.get(trackId);
  if (!pending) {
    pending = window.encore.catalog.quality(trackId).catch(() => null);
    asked.set(trackId, pending);
    // one that couldn't be told is asked for again next time
    void pending.then((quality) => !quality && asked.get(trackId) === pending && asked.delete(trackId));
    if (asked.size > 50) asked.delete(asked.keys().next().value!);
  }
  return pending;
}

const CODECS: Record<string, string> = { opus: "Opus", "mp4a.40.2": "AAC", "mp4a.40.5": "HE-AAC", mp3: "MP3", flac: "FLAC", alac: "Apple Lossless", aiff: "AIFF", vorbis: "Vorbis", wav: "WAV" };

/** "Opus", "AAC" */
export const codecName = (q: StreamQuality): string => CODECS[q.codec] ?? q.codec.toUpperCase();

/** finer than a CD: more than 16 bits, or more than 48,000 samples a second */
export const isHiRes = (q: StreamQuality): boolean => !!q.lossless && ((q.bits ?? 16) > 16 || q.sampleRate > 48_000);

/** "Hi-res" or "Lossless", where there's little room */
export const shortQuality = (q: StreamQuality): string => (isHiRes(q) ? "Hi-res" : "Lossless");

/** "96 kHz" */
export const inKHz = (rate: number): string => `${Number((rate / 1000).toFixed(1))} kHz`;

/** "Opus · 141 kbps · 48 kHz", with "· Premium" for YouTube Premium audio; "FLAC · 24-bit · 96 kHz · hi-res lossless" */
export function describeQuality(q: StreamQuality): string {
  return [codecName(q), q.lossless && q.bits ? `${q.bits}-bit` : q.kbps > 0 && `${q.kbps} kbps`, q.sampleRate > 0 && inKHz(q.sampleRate), q.premium && "Premium", isHiRes(q) ? "hi-res lossless" : q.lossless && "lossless"]
    .filter(Boolean)
    .join(" · ");
}

const loudnessAsked = new Map<string, Promise<number | null>>();

/**
 * how loud the song is mastered, in dB against YouTube's reference level
 * (ReplayGain's opposite for your own files), or null when it isn't known
 */
export function useLoudness(track: Track | null): number | null {
  const [db, setDb] = useState<number | null>(null);
  const id = track && track.source !== "local" && !isLive(track) ? track.id : null;
  useEffect(() => {
    setDb(null);
    if (!id || !track) return;
    let pending = loudnessAsked.get(id);
    if (!pending) {
      pending = track.source === "audius" ? measureLoudness(track) : window.encore.catalog.loudness(id).catch(() => null);
      loudnessAsked.set(id, pending);
      if (loudnessAsked.size > 50) loudnessAsked.delete(loudnessAsked.keys().next().value!);
    }
    let alive = true;
    void pending.then((v) => alive && setDb(v));
    return () => {
      alive = false;
    };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (track?.source === "local") return typeof track.gainDb === "number" ? -track.gainDb : null;
  if (track && isLive(track)) return knownLoudness(track.id) ?? null;
  return db;
}

/** the format the song plays in, or null while it's unknown */
export function useStreamQuality(track: Track | null): StreamQuality | null {
  const [found, setFound] = useState<{ id: string; quality: StreamQuality | null } | null>(null);
  const id = track?.id ?? null;
  const known = !!found?.quality && found.id === id;
  // one that couldn't be told before the song played can be once it does
  const playing = usePlayer((s) => s.status === "playing");
  useEffect(() => {
    if (!id || known) return;
    let alive = true;
    void qualityOf(id).then((quality) => alive && setFound({ id, quality }));
    return () => {
      alive = false;
    };
  }, [id, playing, known]);
  // a station says it itself once it's on
  const live = useStations((s) => (isLive(track) && s.now?.id === track?.sourceId ? s.now?.quality : undefined));
  return live ?? (found && found.id === id ? found.quality : null);
}
