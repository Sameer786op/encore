import { Pause, Play } from "lucide-react";
import type { DailyMix } from "@shared/types";
import { Artwork } from "@/components/Artwork";
import { navigate } from "@/nav/store";
import { usePlayCollection } from "@/pages/usePlayCollection";
import { formatTotal } from "@/lib/format";
import { Label, Tile } from "./Tile";

// Daily Mix 1: who's in it, beside four of its covers.

/** "The Weeknd, Dua Lipa and 23 more." from the artists the mix plays most */
export function mixHeadline(mix: DailyMix): string {
  const counts = new Map<string, number>();
  for (const t of mix.tracks) {
    const name = t.artists[0]?.name;
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const names = [...counts].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  if (names.length === 0) return mix.description;
  if (names.length === 1) return `${names[0]}.`;
  if (names.length === 2) return `${names[0]} and ${names[1]}.`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} more.`;
}

export function MixHeadline({ mix, index = 0 }: { mix: DailyMix; index?: number }) {
  const { play, playing } = usePlayCollection(mix.tracks, { kind: "mix", label: mix.title, id: mix.id });
  const covers = [...new Set(mix.tracks.map((t) => t.artwork).filter((a): a is string => !!a))].slice(0, 4);
  return (
    <Tile index={index} label={mix.title} className="flex h-full">
      {/* covers first: they say more about a mix than its name */}
      <div className="grid aspect-square h-full shrink-0 grid-cols-2 grid-rows-2">
        {covers.map((src) => (
          <Artwork key={src} src={src} className="size-full" />
        ))}
      </div>
      <button onClick={() => navigate({ name: "mix", id: mix.id })} aria-label={`Open ${mix.title}`} className="absolute inset-0 cursor-pointer" />
      <div className="pointer-events-none relative flex min-w-0 flex-1 flex-col p-4">
        <Label>{mix.title}</Label>
        <h3 className="mt-1 line-clamp-3 font-display text-[17px] font-bold leading-[1.15] tracking-[-0.025em]">{mixHeadline(mix)}</h3>
        <div className="mt-auto flex items-center gap-2.5">
          <PlayDot playing={playing} onClick={play} label={playing ? `Pause ${mix.title}` : `Play ${mix.title}`} />
          <span className="truncate text-[12px] font-medium text-ink-2">{formatTotal(mix.tracks)}</span>
        </div>
      </div>
    </Tile>
  );
}

/** the small chrome play button the tiles share */
export function PlayDot({ playing, onClick, label, className }: { playing: boolean; onClick: () => void; label: string; className?: string }) {
  return (
    <button onClick={onClick} aria-label={label} className={`chrome pressable pointer-events-auto grid size-10 shrink-0 place-items-center rounded-full ${className ?? ""}`}>
      {playing ? <Pause className="size-[17px]" fill="currentColor" strokeWidth={0} /> : <Play className="ml-0.5 size-[17px]" fill="currentColor" strokeWidth={0} />}
    </button>
  );
}
