import { Toggle, Segmented } from "@/components/common";
import { YOUTUBE_CHOICES } from "@/components/Bitrate";
import { useLocal } from "@/imports/store";
import { describeQuality, useStreamQuality } from "@/player/quality";
import { useOfficial } from "@/player/official";
import { useCurrentTrack } from "@/player/store";
import { useSettings } from "@/settings/store";
import { useAsHeard } from "@/stations/store";
import { plural } from "@/lib/format";
import { Card, Row } from "./parts";

/** what's playing right now, and what it really plays at */
function PlayingNow() {
  const track = useCurrentTrack();
  const shown = useAsHeard(track);
  const quality = useStreamQuality(track);
  const official = useOfficial((s) => s.track !== null && s.track.id === track?.id);
  if (!track || !shown || official || !quality) return null;
  return (
    <Row title="Playing now" body={shown.title}>
      <span className="whitespace-nowrap text-[13px] font-semibold tabular-nums text-ink">{describeQuality(quality)}</span>
    </Row>
  );
}

/** every place songs come from, with what each plays at */
export function SourceSettings() {
  const quality = useSettings((s) => s.youtubeQuality);
  const sources = useSettings((s) => s.sources);
  const update = useSettings((s) => s.update);
  const files = useLocal((s) => s.state.tracks);
  return (
    <Card>
      <PlayingNow />
      <Row title="YouTube Music" body="Nearly every song there is. It sends 130 to 160 kbps, or about 256 kbps with a connected account that has Premium. 128 kbps uses less data.">
        <Segmented label="YouTube Music quality" value={quality} options={YOUTUBE_CHOICES} onChange={(youtubeQuality) => update({ youtubeQuality })} />
      </Row>
      <Row title="Audius" body="Songs their artists share for free: electronic, hip-hop, phonk, remixes and more. Every one plays at 320 kbps. Turned off, it stays out of Search.">
        <Toggle checked={sources.audius} onChange={(audius) => update({ sources: { ...sources, audius } })} label="Audius in Search" />
      </Row>
      <Row title="Live radio" body="Stations from around the world, for free. Each one shows what it broadcasts at: most of them 128 kbps, the best 320. Turned off, it stays out of Search.">
        <Toggle checked={sources.radio} onChange={(radio) => update({ sources: { ...sources, radio } })} label="Live radio in Search" />
      </Row>
      <Row title="Your own files" body="Played exactly as they are, up to lossless FLAC.">
        <span className="whitespace-nowrap text-[13px] tabular-nums text-ink-2">{files > 0 ? plural(files, "song") : "None yet"}</span>
      </Row>
    </Card>
  );
}
