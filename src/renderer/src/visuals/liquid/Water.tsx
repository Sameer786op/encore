import { useId, useLayoutEffect, useRef, useState } from "react";
import { useSettings } from "@/settings/store";
import { hasPicture, hasSea } from "@/ui/appearance";
import { refractionMap } from "@/visuals/refraction";

// Clear water that fills the button it's put in: `<WaterFill r={25} />` as its first child. Over the lake or a picture
// it really bends what's behind it, the way a drop on a window does; only small pieces do, since what's behind them
// moves and is bent again every frame. Elsewhere the `water` of styles.css is all there is to see.

const canBend = typeof CSS !== "undefined" && CSS.supports("backdrop-filter", "url(#x)");

export function WaterFill({ r, bend = 15 }: { r: number; bend?: number }) {
  const box = useRef<HTMLSpanElement>(null);
  const id = `w${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  // on a slower computer nothing behind the panes is worked out again as it moves
  const see = useSettings((s) => (hasPicture(s) || hasSea(s)) && s.sea !== "light");
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !see || !canBend) return;
    const measure = () => setSize((s) => (s?.w === el.offsetWidth && s.h === el.offsetHeight ? s : { w: el.offsetWidth, h: el.offsetHeight }));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [see]);
  const map = see && canBend && size && size.w > 0 && size.h > 0 ? refractionMap(size.w, size.h, r, Math.min(r, size.h / 2)) : null;
  const filter = map ? `blur(0.8px) url(#${id}) saturate(1.15) brightness(1.08)` : see ? "blur(6px) saturate(1.3)" : undefined;
  return (
    <span ref={box} aria-hidden className="pointer-events-none absolute inset-0 -z-[1] overflow-hidden" style={{ borderRadius: r, backdropFilter: filter, WebkitBackdropFilter: filter }}>
      {map && size && (
        <svg width="0" height="0" className="absolute">
          <filter id={id} x="0" y="0" width={size.w} height={size.h} filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
            <feImage href={map} x="0" y="0" width={size.w} height={size.h} preserveAspectRatio="none" result="map" />
            <feDisplacementMap in="SourceGraphic" in2="map" scale={bend * 2} xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </svg>
      )}
      <span className="water absolute inset-0 bg-white/10 moss:bg-snow/40" style={{ borderRadius: r }} />
      {/* the window shining in it */}
      <span className="absolute left-[9%] top-[13%] h-[22%] w-[26%] rounded-full bg-[radial-gradient(closest-side,rgb(255_255_255/0.75),transparent)]" />
    </span>
  );
}
