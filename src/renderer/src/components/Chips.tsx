import { useId } from "react";
import { motion } from "motion/react";
import { cn } from "@/lib/cn";

/** a row of choices as chips, wrapping where it has to; the lava slides to the one picked. `null` is none of them */
export function Chips<T extends string>({ label, value, options, onChange, className }: { label: string; value: T | null; options: { id: T; name: string }[]; onChange: (value: T) => void; className?: string }) {
  const group = useId();
  return (
    <div role="radiogroup" aria-label={label} className={cn("flex flex-wrap gap-2", className)}>
      {options.map(({ id, name }) => (
        <button
          key={id}
          role="radio"
          aria-checked={value === id}
          onClick={() => onChange(id)}
          className={cn("pressable relative h-8 rounded-full px-4 text-[13px] font-semibold transition-[color,filter] duration-200", value === id ? "text-on-lava" : "glass-control text-ink hover:brightness-125")}
        >
          {value === id && <motion.span layoutId={`chip-${group}`} transition={{ type: "spring", stiffness: 520, damping: 40 }} className="absolute inset-0 rounded-full molten" />}
          <span className="relative">{name}</span>
        </button>
      ))}
    </div>
  );
}
