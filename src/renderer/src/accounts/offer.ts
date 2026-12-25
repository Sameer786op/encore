import type { Track } from "@shared/types";
import { openModal, useModal } from "@/ui/modal";
import { toast, useToasts } from "@/ui/toast";

const MESSAGE = "YouTube stopped this song after the start. Press play to try again, or connect an account with YouTube Premium.";
/** they said not now: until Vyse Music opens again a message does */
let declined = false;

/** a song plays again, so there's nothing left to say */
export function withdrawOffer(): void {
  const { toasts, dismiss } = useToasts.getState();
  toasts.filter((t) => t.message === MESSAGE).forEach((t) => dismiss(t.id));
}

/** YouTube stopped `song` after its start: the card that says so comes up by itself, once */
export function offerAccount(song: Track): void {
  const { modal } = useModal.getState();
  if (modal?.kind === "connect-youtube") return;
  const show = () => openModal({ kind: "connect-youtube", song, onNotNow: () => (declined = true) });
  if (!declined && !modal) return show();
  if (useToasts.getState().toasts.some((t) => t.message === MESSAGE)) return;
  toast(MESSAGE, { kind: "error", durationMs: 20_000, action: { label: "Connect", run: show } });
}
