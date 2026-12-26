import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

// Covers for the collections that have no artwork of their own (Liked Songs, Moments, Local files): their sign over a
// pool of lava, each lit from its own side.

const LIGHTS = {
  liked: "radial-gradient(70% 46% at 30% 6%, rgb(255 255 255 / 0.2), transparent 72%), radial-gradient(120% 88% at 62% 112%, var(--lava-4), var(--lava-3) 34%, var(--lava-2) 66%, transparent 100%)",
  moments: "radial-gradient(70% 46% at 66% 4%, rgb(255 255 255 / 0.16), transparent 72%), radial-gradient(120% 84% at 30% 114%, var(--lava-3), var(--lava-2) 52%, transparent 100%)",
  local: "radial-gradient(70% 46% at 30% 4%, rgb(255 255 255 / 0.13), transparent 72%), radial-gradient(120% 80% at 86% 116%, var(--lava-3), var(--lava-2) 46%, transparent 96%)",
} as const;

export function GlowCover({ tone, icon, className }: { tone: keyof typeof LIGHTS; icon: ReactNode; className?: string }) {
  return (
    <div className={cn("relative isolate grid shrink-0 place-items-center overflow-hidden bg-[var(--lava-1)] text-[#fff6f0]", className)} style={{ backgroundImage: LIGHTS[tone] }}>
      <span aria-hidden className="pointer-events-none absolute inset-0 rounded-[inherit] shadow-[inset_0_1px_0_rgb(255_255_255/0.16)]" />
      <span className="relative grid size-full place-items-center drop-shadow-[0_5px_14px_color-mix(in_srgb,var(--lava-1)_80%,transparent)]">{icon}</span>
    </div>
  );
}
