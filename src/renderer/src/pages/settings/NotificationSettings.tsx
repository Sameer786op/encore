import { Toggle } from "@/components/common";
import { useSettings } from "@/settings/store";
import { Card, Group, Row } from "./parts";

export function NotificationSettings() {
  const settings = useSettings();
  return (
    <>
      <Group title="New releases">
        <Card>
          <Row
            title="Tell me about new releases"
            body="A notification when an artist you listen to or follow puts out a new album or single. Vyse Music checks a few times a day while it's open."
          >
            <Toggle checked={settings.releaseAlerts} onChange={(releaseAlerts) => settings.update({ releaseAlerts })} label="New release notifications" />
          </Row>
        </Card>
      </Group>
      <Group title="Highlights and Wrap">
        <Card>
          <Row
            title="Tell me when they're ready"
            body="On the 1st of each month Vyse Music tells the month that just ended, and on 31 December your whole year: your Wrap. If the computer is off that day, they're made the next time Vyse Music opens."
          >
            <Toggle checked={settings.highlightAlerts} onChange={(highlightAlerts) => settings.update({ highlightAlerts })} label="Highlights notifications" />
          </Row>
        </Card>
      </Group>
    </>
  );
}
