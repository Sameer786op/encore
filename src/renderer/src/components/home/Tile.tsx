import type { CSSProperties, ReactNode, Ref } from "react";
import { motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/cn";

// The tiles Home's wall and the full-screen player are made of, and their small parts.

export function Tile({ children, className, index = 0, label, style, ref }: { children: ReactNode; className?: string; index?: number; label?: string; style?: CSSProperties; ref?: Ref<HTMLElement> }) {
  const still = useReducedMotion();
  return (
    <motion.section
      ref={ref}
      aria-label={label}
      initial={still ? false : { opacity: 0, scale: 0.94 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ type: "spring", stiffness: 300, damping: 28, delay: Math.min(index, 10) * 0.022 }}
      className={cn("tile group/tile relative isolate min-w-0 overflow-hidden", className)}
      style={style}
    >
      {children}
    </motion.section>
  );
}

/** a colour wash behind a tile's content */
export function Glow({ className, style }: { className?: string; style?: CSSProperties }) {
  return <span aria-hidden className={cn("pointer-events-none absolute inset-0 -z-[1] transition-[background] duration-700", className)} style={style} />;
}

/** a small line of text that says what the thing under it is */
export function Label({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("text-[12.5px] font-semibold text-ink-2", className)}>{children}</div>;
}

export function TileHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h3 className="truncate text-[12.5px] font-semibold text-ink-2">{title}</h3>
      {children}
    </div>
  );
}
