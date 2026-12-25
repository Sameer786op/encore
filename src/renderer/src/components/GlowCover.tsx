import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

// Covers for the collections that have no artwork of their own (Liked Songs, Moments, Local files): their sign in
// polished metal on black, each lit from its own side.

const LIGHTS = {
  liked: "radial-gradient(90% 90% at 18% 6%, #3a3e49, transparent 70%)",
  moments: "radial-gradient(90% 80% at 50% 0%, #40444f, transparent 72%)",
  local: "radial-gradient(90% 90% at 88% 100%, #353944, transparent 70%)",
} as const;

export function GlowCover({ tone, icon, className }: { tone: keyof typeof LIGHTS; icon: ReactNode; className?: string }) {
  return (
    <div className={cn("relative isolate grid shrink-0 place-items-center overflow-hidden bg-[#101013] text-[#dfe4ee]", className)} style={{ backgroundImage: LIGHTS[tone] }}>
      <span aria-hidden className="pointer-events-none absolute inset-0 rounded-[inherit] shadow-[inset_0_1px_0_rgb(255_255_255/0.16)]" />
      <span className="relative grid size-full place-items-center drop-shadow-[0_6px_14px_rgb(0_0_0/0.55)] [&_svg]:drop-shadow-[0_-1px_0_rgb(255_255_255/0.55)]">{icon}</span>
    </div>
  );
}
