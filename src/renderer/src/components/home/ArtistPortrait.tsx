import { useState } from "react";
import { artAt } from "@/lib/art";
import { cn } from "@/lib/cn";
import { Tile } from "./Tile";

// An artist, filling their tile. Home shows your top artist; the full-screen player shows whoever you're
// listening to.

export function Portrait({
  name,
  artwork,
  what,
  line,
  badge,
  label,
  onOpen,
  className,
  index = 0,
}: {
  name: string;
  artwork?: string;
  /** what they are to you: "Your top artist" */
  what: string;
  line?: string;
  badge?: string | null;
  label: string;
  onOpen?: () => void;
  className?: string;
  index?: number;
}) {
  const [loaded, setLoaded] = useState<string>();
  const src = artwork ? artAt(artwork, 720) : undefined;

  return (
    <Tile index={index} label={label} className={className}>
      {src ? (
        <img
          key={src}
          src={src}
          alt=""
          draggable={false}
          referrerPolicy="no-referrer"
          onLoad={() => setLoaded(src)}
          ref={(img) => void (img?.complete && img.naturalWidth > 0 && loaded !== src && setLoaded(src))}
          className={cn(
            "absolute inset-0 -z-[2] size-full object-cover object-[50%_22%] transition-[opacity,scale] duration-700 ease-[cubic-bezier(0.32,0.72,0,1)] group-hover/tile:scale-[1.04]",
            loaded === src ? "opacity-100" : "opacity-0",
          )}
        />
      ) : (
        <span aria-hidden className="absolute inset-0 -z-[2] grid place-items-center bg-[#151518] font-display text-[120px] font-bold text-snow/10">
          {name.slice(0, 1)}
        </span>
      )}
      {/* a dark floor for the words */}
      <span aria-hidden className="absolute inset-0 -z-[1] bg-[linear-gradient(180deg,transparent_42%,rgb(0_0_0/0.82))]" />
      {onOpen && <button onClick={onOpen} aria-label={`Open ${name}`} className="absolute inset-0 z-[1] cursor-pointer" />}
      {badge && <span className="absolute right-3 top-3 rounded-full bg-black/60 px-2.5 py-1 text-[11.5px] font-semibold text-snow">{badge}</span>}
      <div className="pointer-events-none absolute inset-x-4 bottom-4 text-snow">
        <span className="block text-[12px] font-semibold text-snow/75">{what}</span>
        {/* a long word gets smaller type rather than breaking in two */}
        <h2 className={cn("mt-0.5 line-clamp-2 pb-[0.06em] font-display font-bold leading-[1.12] tracking-[-0.03em] [overflow-wrap:anywhere]", Math.max(...name.split(/\s+/).map((w) => w.length)) > 8 ? "text-[17px]" : "text-[21px]")}>{name}</h2>
        {line && <span className="mt-1 block truncate text-[12px] font-medium text-snow/75">{line}</span>}
      </div>
    </Tile>
  );
}
