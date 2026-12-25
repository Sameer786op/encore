import type { ReactNode } from "react";
import { motion } from "motion/react";
import { BlurTitle } from "./common";

interface CollectionHeaderProps {
  art: ReactNode;
  kind: string;
  title: string;
  meta: ReactNode;
  actions?: ReactNode;
  onTitleClick?: () => void;
}

const EASE = [0.32, 0.72, 0, 1] as const;

/** how big a page title can be and still fit in two lines */
export function titleSize(title: string): string {
  return title.length > 40 ? "text-[30px] @min-[860px]:text-[34px]" : title.length > 20 ? "text-[38px] @min-[860px]:text-[46px]" : "text-[46px] @min-[860px]:text-[60px]";
}

/**
 * The header on album, playlist, mix and Liked Songs pages: the cover and a big
 * title.
 */
export function CollectionHeader({ art, kind, title, meta, actions, onTitleClick }: CollectionHeaderProps) {
  return (
    <header className="@container">
      <div className="flex items-end gap-7 @min-[860px]:gap-10">
        <motion.div
          initial={{ opacity: 0, scale: 0.94, y: 8 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ type: "spring", stiffness: 240, damping: 28 }}
          className="relative isolate shrink-0"
        >
          <div className="size-[200px] overflow-hidden rounded-[22px] shadow-[0_0_0_1px_var(--ring)] @min-[760px]:size-[232px] @min-[1100px]:size-[264px]">
            {art}
          </div>
        </motion.div>
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.55, delay: 0.05, ease: EASE }} className="min-w-0 flex-1 pb-1">
          <BlurTitle
            text={title}
            onClick={onTitleClick}
            className={`line-clamp-2 pb-[0.06em] font-display font-bold leading-[1.02] tracking-[-0.045em] ${titleSize(title)} ${onTitleClick ? "cursor-pointer" : ""}`}
          />
          <div className="mt-3 flex flex-wrap items-center gap-x-1.5 text-[14px] text-ink-2">
            <span className="font-semibold text-ink">{kind}</span>
            <Dot />
            {meta}
          </div>
          {actions && (
            <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, delay: 0.16, ease: EASE }} className="mt-6 flex items-center gap-2.5">
              {actions}
            </motion.div>
          )}
        </motion.div>
      </div>
    </header>
  );
}

export function Dot() {
  return <span className="text-ink-3">·</span>;
}
