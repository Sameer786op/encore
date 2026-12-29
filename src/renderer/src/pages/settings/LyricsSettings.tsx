import { Segmented } from "@/components/common";
import { useSettings } from "@/settings/store";
import { EdgeLightSettings } from "./EdgeLightSettings";
import { Card, Group, Row } from "./parts";

export function LyricsSettings() {
  const settings = useSettings();
  return (
    <>
      <Group title="In the full-screen player">
        <Card>
          <Row title="Text size" body="How big the words are.">
            <Segmented
              label="Lyrics size"
              value={settings.lyricsSize}
              onChange={(lyricsSize) => settings.update({ lyricsSize })}
              options={[
                { value: "small", label: "Small" },
                { value: "medium", label: "Medium" },
                { value: "large", label: "Large" },
              ]}
            />
          </Row>
          <EdgeLightSettings />
        </Card>
      </Group>
    </>
  );
}
