import { Equalizer } from "@/components/Equalizer";
import { PausedForPureSound } from "@/components/PureSound";
import { SPACE_OPTIONS, SPEED_OPTIONS, spaceNote, turns } from "@/components/SpaceSound";
import { Segmented, Toggle } from "@/components/common";
import { useSettings } from "@/settings/store";
import { cn } from "@/lib/cn";
import { Card, Group, Row } from "./parts";

// Settings → Sound: how songs sound, from untouched to going round your head.

export function SoundSettings() {
  const settings = useSettings();
  return (
    <>
      <Group title="Volume and clarity">
        <Card>
          <Row
            title="Pure sound"
            body="Plays every song exactly as it comes, with nothing in the way: no equalizer, volume levelling, speed or reverb. Their settings come back when you turn it off. Spatial sound still works with it."
          >
            <Toggle checked={settings.pureSound} onChange={(pureSound) => settings.update({ pureSound })} label="Pure sound" />
          </Row>
          <Row
            title="Volume levelling"
            body={settings.pureSound ? "Paused while Pure sound is on." : "Plays every song at about the same loudness, so a quiet song isn't followed by a loud one."}
          >
            <Toggle checked={settings.levelling} onChange={(levelling) => settings.update({ levelling })} label="Volume levelling" disabled={settings.pureSound} />
          </Row>
        </Card>
      </Group>
      <Group title="Spatial sound">
        <Card>
          <Row title="Mode" body={spaceNote(settings.space)}>
            <Segmented
              label="Spatial sound"
              value={settings.space.mode}
              options={SPACE_OPTIONS.map((o) => ({ value: o.value, label: o.value === "spatial" ? "Spatial Audio" : o.value === "both" ? "8D + Spatial" : o.name }))}
              onChange={(mode) => settings.update({ space: { ...settings.space, mode } })}
            />
          </Row>
          {turns(settings.space.mode) && (
            <Row title="8D speed" body="How fast the sound goes round your head.">
              <Segmented
                label="8D speed"
                value={settings.space.speed}
                options={SPEED_OPTIONS.map((o) => ({ value: o.value, label: o.name }))}
                onChange={(speed) => settings.update({ space: { ...settings.space, speed } })}
              />
            </Row>
          )}
        </Card>
      </Group>
      <Group
        title="Equalizer"
        action={<Toggle checked={settings.eq.enabled} onChange={(enabled) => settings.updateEq({ enabled })} label="Equalizer" disabled={settings.pureSound} />}
      >
        {settings.pureSound && <PausedForPureSound what="The equalizer" className="mb-3" />}
        <div inert={settings.pureSound} className={cn("transition-opacity duration-300", settings.pureSound && "opacity-40")}>
          <Equalizer />
        </div>
      </Group>
    </>
  );
}
