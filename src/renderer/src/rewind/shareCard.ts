import { useEffect, useState } from "react";
import type { Rewind } from "@shared/types";
import { useSettings } from "@/settings/store";

// The picture to share: a story-sized (1080×1920) card of a month's highlights or a year's Wrap, drawn on a
// canvas only when it's asked for (the drawing code loads then too), then kept as a PNG. Nothing of it stays
// in memory once the story closes.

export interface ShareCard {
  png: Uint8Array | null;
  /** a blob: URL of the PNG, for showing it */
  url: string | null;
  error: string | null;
}

export function useShareCard(data: Rewind): ShareCard {
  const icon = useSettings((s) => s.appIcon);
  const [card, setCard] = useState<ShareCard>({ png: null, url: null, error: null });
  useEffect(() => {
    let alive = true;
    let url: string | null = null;
    setCard({ png: null, url: null, error: null });
    import("./shareCardDraw")
      .then(({ drawShareCard }) => drawShareCard(data, icon))
      .then(async (blob) => {
        const png = new Uint8Array(await blob.arrayBuffer());
        if (!alive) return;
        url = URL.createObjectURL(blob);
        setCard({ png, url, error: null });
      })
      .catch(() => alive && setCard({ png: null, url: null, error: "Couldn't draw the picture" }));
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [data, icon]);
  return card;
}
