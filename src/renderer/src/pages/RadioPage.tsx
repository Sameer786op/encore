import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { RadioTower } from "lucide-react";
import { STATION_KINDS, type StationKind } from "@shared/sources";
import type { Station } from "@shared/types";
import { CardGrid, StationCard } from "@/components/Cards";
import { Chips } from "@/components/Chips";
import { EmptyState, PageTitle } from "@/components/common";
import { FindField } from "@/components/ListTools";
import { useStations } from "@/stations/store";
import { useAsync } from "./useAsync";

// Live radio: stations on the air, by kind, with the ones you keep first. The number on each is what it broadcasts at.

/** the country Windows is set to, once it's known */
let country: string | null | undefined;
export function useCountry(): string | null {
  const [name, setName] = useState(country ?? null);
  useEffect(() => {
    if (country !== undefined) return;
    void window.encore.stations.country().then(
      (found) => setName((country = found)),
      () => undefined,
    );
  }, []);
  return name;
}

export const kindName = (kind: StationKind, near: string | null): string => (kind === "near" ? (near ? `In ${near}` : "Popular") : (STATION_KINDS.find((k) => k.id === kind)?.name ?? ""));

function GridSkeleton() {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(172px,1fr))] gap-x-5 gap-y-6">
      {Array.from({ length: 12 }, (_, i) => (
        <div key={i}>
          <div className="skeleton aspect-square rounded-[18px]" />
          <div className="skeleton mt-3 h-3.5 w-3/4 rounded" />
          <div className="skeleton mt-2 h-3 w-1/2 rounded" />
        </div>
      ))}
    </div>
  );
}

/** what was typed, once it has stood still for a moment */
export function useSettled(value: string, ms = 350): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

export function RadioPage() {
  const near = useCountry();
  const saved = useStations((s) => s.saved);
  const [kind, setKind] = useState<StationKind | "yours">(saved.length > 0 ? "yours" : "near");
  const [query, setQuery] = useState("");
  const words = useSettled(query.trim());
  const searching = words.length >= 2;
  const yours = !searching && kind === "yours";
  const { data, error, retry } = useAsync<Station[]>(() => (searching ? window.encore.stations.search(words) : kind === "yours" ? Promise.resolve([]) : window.encore.stations.browse(kind)), searching ? `find:${words}` : kind);
  const list = yours ? saved : data;
  const label = searching ? `Radio: "${words}"` : yours ? "Your stations" : `Radio: ${kindName(kind as StationKind, near)}`;
  const kinds = [...(saved.length > 0 || kind === "yours" ? [{ id: "yours" as const, name: "Your stations" }] : []), ...STATION_KINDS.map((k) => ({ id: k.id, name: kindName(k.id, near) }))];

  return (
    <div className="px-9 pb-10 pt-[84px]">
      <PageTitle title="Live radio" />
      <p className="mt-2 max-w-[760px] text-pretty text-[14px] leading-relaxed text-ink-2">Real stations from around the world, free to listen to. The number on each one is what it broadcasts at.</p>
      <div className="mb-7 mt-6 flex flex-wrap items-center gap-2">
        <FindField value={query} onChange={setQuery} placeholder="Find a station" className="mr-1 h-8" />
        <Chips label="Kinds of station" value={searching ? null : kind} options={kinds} onChange={(next) => (setQuery(""), setKind(next))} />
      </div>
      {error ? (
        <EmptyState
          icon={<RadioTower className="size-7" />}
          title="Couldn't get the stations"
          body="The station directory isn't answering. Check your connection and try again."
          action={
            <button onClick={retry} className="glass-control pressable rounded-full px-5 py-2.5 text-[13.5px] font-semibold text-ink hover:brightness-125">
              Try again
            </button>
          }
        />
      ) : !list ? (
        <GridSkeleton />
      ) : list.length === 0 ? (
        <p className="py-16 text-center text-[13.5px] text-ink-3">{yours ? "Press the heart on a station to keep it here." : searching ? `No station called "${words}" is on the air.` : "No stations of this kind are on the air."}</p>
      ) : (
        <motion.div key={label} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.32, ease: [0.32, 0.72, 0, 1] }}>
          <CardGrid>
            {list.map((station, i) => (
              <StationCard key={station.track.id} station={station} list={list} index={i} label={label} />
            ))}
          </CardGrid>
        </motion.div>
      )}
    </div>
  );
}
