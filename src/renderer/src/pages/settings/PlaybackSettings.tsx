import { Segmented, Toggle } from "@/components/common";
import { usePlayer } from "@/player/store";
import { useSettings } from "@/settings/store";
import { Card, Group, Row } from "./parts";

// Settings → Playback: how one song follows another, and what stops the music.

const CROSSFADE_STEPS = [0, 1, 2, 3, 4, 5, 6, 8, 10, 12];

export function PlaybackSettings() {
  const settings = useSettings();
  const autoplay = usePlayer((s) => s.autoplay);
  const setAutoplay = usePlayer((s) => s.setAutoplay);
  const stepIndex = Math.max(0, CROSSFADE_STEPS.indexOf(settings.crossfadeSeconds));
  return (
    <>
      <Group title="From one song to the next">
        <Card>
          <Row
            title="Crossfade"
            body={settings.crossfadeSeconds === 0 ? "Off: each song starts the moment the last one ends, with no gap." : `Songs blend into each other over ${settings.crossfadeSeconds} seconds.`}
          >
            <div className="flex w-64 items-center gap-3">
              <input
                type="range"
                min={0}
                max={CROSSFADE_STEPS.length - 1}
                step={1}
                value={stepIndex}
                aria-label="Crossfade length"
                onChange={(e) => settings.update({ crossfadeSeconds: CROSSFADE_STEPS[Number(e.target.value)] })}
                className="range flex-1"
                style={{ "--fill": `${(stepIndex / (CROSSFADE_STEPS.length - 1)) * 100}%` } as React.CSSProperties}
              />
              <span className="w-10 text-right text-[13px] tabular-nums text-ink-2">{settings.crossfadeSeconds === 0 ? "Off" : `${settings.crossfadeSeconds}s`}</span>
            </div>
          </Row>
          <Row title="Crossfade inside albums" body="Off keeps albums gapless, the way live records and DJ mixes are meant to flow.">
            <Toggle checked={settings.crossfadeSameAlbum} onChange={(crossfadeSameAlbum) => settings.update({ crossfadeSameAlbum })} label="Crossfade inside albums" />
          </Row>
          <Row
            title="Smart transitions"
            body={
              settings.crossfadeSeconds > 0
                ? "Starts the crossfade as a song fades out or goes quiet, instead of a set time before it ends. Songs that stop dead crossfade as usual."
                : "Skips the silence at the end of a song, so the next one starts when the music stops."
            }
          >
            <Toggle checked={settings.smartTransitions} onChange={(smartTransitions) => settings.update({ smartTransitions })} label="Smart transitions" />
          </Row>
          <Row title="Autoplay" body="Keep playing similar songs when your queue ends.">
            <Toggle checked={autoplay} onChange={setAutoplay} label="Autoplay" />
          </Row>
        </Card>
      </Group>
      <Group title="While you listen">
        <Card>
          <Row title="Double-click a song" body={settings.doubleClick === "play" ? "Plays it now, followed by the rest of the list." : "Adds it to the end of your queue, without stopping what's playing."}>
            <Segmented
              label="Double-click a song"
              value={settings.doubleClick}
              options={[
                { value: "play", label: "Play" },
                { value: "queue", label: "Add to queue" },
              ]}
              onChange={(doubleClick) => settings.update({ doubleClick })}
            />
          </Row>
          <Row title="Pause when headphones are unplugged" body="Also when Bluetooth headphones or speakers disconnect, so the music doesn't carry on out loud.">
            <Toggle checked={settings.pauseOnUnplug} onChange={(pauseOnUnplug) => settings.update({ pauseOnUnplug })} label="Pause when headphones are unplugged" />
          </Row>
        </Card>
      </Group>
    </>
  );
}
