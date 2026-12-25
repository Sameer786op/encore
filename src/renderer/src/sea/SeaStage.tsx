import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useDoor } from "@/accounts/door";
import { useNav } from "@/nav/store";
import { useCurrentTrack, usePlayer } from "@/player/store";
import { useSettings } from "@/settings/store";
import { seaFailed } from "@/ui/appearance";
import { openMenu } from "@/ui/menu";
import { useView } from "@/ui/view";
import { artAt } from "@/lib/art";
import { bassMeter } from "@/visuals/gl";
import { useLiquid } from "@/visuals/metal/LiquidLayer";
import { metalLook, onMetal, type Colour } from "@/visuals/metal/painter";
import { forGlow } from "@/visuals/palette";
import { usePalette } from "@/visuals/usePalette";
import { songArt } from "./art";
import { BeatFinder } from "./beat";
import { songKey, type SeaItem, type Shelf } from "./shelves";
import { sea, toFront, useSea } from "./store";
import { World } from "./world";

// The canvas behind the whole app, and its clock. It draws as often as there's something to see: at the screen's own
// rate while anything moves, 60 times a second while music plays on Home, half that behind a page or when another
// app is in front, and not at all once the music has stopped and the metal has come to rest.

/** the player's height with its gaps, and the queue's width with its own (styles.css, QueuePanel) */
const DOCK = 100;
export const QUEUE_SPACE = 352 + 20;
/** the wheel's turn that moves the shelf one cover along */
const WHEEL = 70;
/** a drag this long moves the shelf one cover along */
const DRAG = 92;
/** while the welcome screen waits for a sign-in, a ring runs out over the sea this often */
const WAITING_MS = 1900;
/** this long after you last moved the shelf, the song that's playing comes back to the front */
const COME_BACK_MS = 9000;

const room = (c: number[] | undefined): Colour => (c ? [(c[0] / 255) ** 1.4, (c[1] / 255) ** 1.4, (c[2] / 255) ** 1.4] : [0.1, 0.11, 0.14]);

/** starts the drawing when the window can show it, and lets the graphics card's memory go with the page */
function useWorld(canvas: RefObject<HTMLCanvasElement | null>): { clock: RefObject<{ wake(): void; pointer(): void }>; ready: boolean } {
  const [ready, setReady] = useState(false);
  const clock = useRef({ wake: () => undefined as void, pointer: () => undefined as void });
  const light = useSettings((s) => s.sea === "light");
  const lighter = useRef(light);
  lighter.current = light;

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    let world: World;
    let frame = 0;
    let last = 0;
    let drew = 0;
    let pointerAt = performance.now();
    let focused = document.hasFocus();
    const still = matchMedia("(prefers-reduced-motion: reduce)");
    const meter = bassMeter();
    const beats = new BeatFinder();
    // how sharp it's drawn, against the window's own pixels; it steps down where the graphics card can't keep up
    let sharp = 1;
    let slow = 0;

    const measure = () => {
      const { queueOpen } = usePlayer.getState();
      const dpr = window.devicePixelRatio || 1;
      const scale = Math.min(lighter.current ? Math.min(dpr, 1) * 0.8 : Math.min(dpr, 2), 2560 / window.innerWidth) * sharp;
      world.resize(window.innerWidth, window.innerHeight, scale, DOCK, queueOpen && !useView.getState().fullscreen && useNav.getState().route.name === "home" ? QUEUE_SPACE : 0);
      wake();
    };
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      const since = now - last;
      const playing = usePlayer.getState().status === "playing" && !still.matches;
      const front = useSea.getState().spots.length === 0 && !useView.getState().fullscreen && useNav.getState().route.name === "home";
      const busy = now - pointerAt < 900 || !world.calm;
      // a little under the target, so a 60 Hz screen never misses every other frame
      const rate = busy && !lighter.current ? 1000 : lighter.current ? 34 : front && focused ? 64 : 34;
      if (now - drew < 1000 / rate - 1) return;
      const dt = Math.min(0.05, (now - drew) / 1000 || 0.016);
      drew = now;
      last = now;
      world.run(playing || (front && focused && now - pointerAt < 6000 && !still.matches));
      if (playing) {
        const { swell, kick } = beats.feed(meter(), dt);
        world.beat(swell, kick);
      } else world.beat(0, 0);
      world.step(dt);
      world.draw();
      // only frames meant to come as fast as they can say whether the card keeps up
      if (busy && !document.hidden && since < 200) {
        slow += since > 24 ? 1 : -0.35;
        slow = Math.max(0, slow);
        if (slow > 45 && sharp > 0.5) {
          sharp *= 0.8;
          slow = 0;
          measure();
        }
      }
      if (!playing && world.still && now - pointerAt > 1500) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
    };
    const wake = () => {
      if (frame || document.hidden) return;
      last = drew = performance.now();
      frame = requestAnimationFrame(tick);
    };
    try {
      world = new World(el, wake);
    } catch (error) {
      console.warn("No sea on this computer:", error);
      useSea.setState({ on: false });
      seaFailed();
      return;
    }
    sea.world = world;
    clock.current = {
      wake,
      pointer: () => {
        pointerAt = performance.now();
        wake();
      },
    };
    if (useLiquid.getState().poured) world.rise();
    const look = () => {
      const { tint, light: silver } = metalLook();
      const { background, wallpaper } = useSettings.getState();
      world.look = { ...world.look, tint, light: silver, clear: background === "artwork" || (background === "wallpaper" && !!wallpaper.url) };
      wake();
    };
    look();
    measure();
    setReady(true);
    const onFocus = () => ((focused = document.hasFocus()), wake());
    const onHide = () => {
      if (!document.hidden) return wake();
      cancelAnimationFrame(frame);
      frame = 0;
    };
    const lost = (e: Event) => {
      // the graphics driver restarted: Home shows its covers the plain way until the app opens again
      e.preventDefault();
      useSea.setState({ on: false });
      seaFailed();
    };
    window.addEventListener("resize", measure);
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onFocus);
    document.addEventListener("visibilitychange", onHide);
    el.addEventListener("webglcontextlost", lost);
    const stops = [
      onMetal(look),
      useSettings.subscribe((s, before) => {
        if (s.background !== before.background || s.wallpaper !== before.wallpaper) look();
        if (s.sea !== before.sea) setTimeout(measure, 0);
      }),
      usePlayer.subscribe((s, before) => {
        if (s.status !== before.status) wake();
        if (s.queueOpen !== before.queueOpen) measure();
      }),
      useView.subscribe(measure),
      useNav.subscribe(measure),
      useLiquid.subscribe((s) => {
        if (!s.poured) return;
        world.rise();
        wake();
      }),
    ];
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", measure);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onFocus);
      document.removeEventListener("visibilitychange", onHide);
      el.removeEventListener("webglcontextlost", lost);
      stops.forEach((stop) => stop());
      world.close();
      if (sea.world === world) sea.world = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return { clock, ready };
}

/** what a click on a cover does: a song plays, anything else comes to the front, and there it opens */
export function pickCover(shelf: Shelf, index: number, playing: string | null): void {
  const item = shelf.items[index];
  if (!item) return;
  const { front } = useSea.getState();
  const inFront = (front[shelf.id] ?? shelf.start) === index;
  toFront(shelf.id, index);
  if (item.track) {
    if (item.track.id === playing) {
      if (inFront) item.open?.();
    } else item.play?.();
  } else if (inFront) item.open?.();
}

export function SeaStage({ shelf, home }: { shelf: Shelf | undefined; home: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { clock, ready } = useWorld(canvas);
  const track = useCurrentTrack();
  const fullscreen = useView((s) => s.fullscreen);
  const shelfId = shelf?.id ?? "";
  const front = useSea((s) => s.front[shelfId]) ?? shelf?.start ?? 0;
  const spot = useSea((s) => s.spots[s.spots.length - 1]?.spot ?? null);
  const singing = usePlayer((s) => !!s.karaoke) && fullscreen;
  const live = home && !fullscreen;
  const shown = useRef("");
  const hand = useRef<{ x: number; along: number; moved: boolean } | null>(null);
  const wheel = useRef(0);

  // ---- what stands there ----
  useLayoutEffect(() => {
    const { world } = sea;
    if (!world || !shelf) return;
    const fresh = shown.current !== shelf.id;
    shown.current = shelf.id;
    world.show(shelf.items, front, fresh);
    clock.current.wake();
  }, [shelf, ready]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    sea.world?.focusOn(front);
    clock.current.wake();
  }, [front, clock, ready]);
  const item: SeaItem | null = track ? { key: songKey(track), title: track.title, sub: "", art: songArt(track.artwork) } : null;
  useLayoutEffect(() => {
    sea.world?.play(item, item?.key ?? "");
    clock.current.wake();
  }, [track?.id, track?.artwork, ready]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    // karaoke has no cover, though a page underneath may still be keeping a place for it
    sea.world?.alone(live ? null : singing ? "nobody" : (spot ?? "nobody"));
    clock.current.wake();
  }, [live, spot, singing, clock, ready]);

  // the welcome screen has the giant letters to itself
  const says = useDoor((s) => (s.door === "open" ? s.says : ""));
  const waiting = useDoor((s) => s.door === "open" && s.waiting);
  useEffect(() => {
    sea.world?.say(says);
    clock.current.wake();
  }, [says, clock, ready]);
  useEffect(() => {
    if (!waiting || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const ring = () => {
      sea.world?.ripple(0, 0.5, 0.8);
      clock.current.wake();
    };
    ring();
    const timer = setInterval(ring, WAITING_MS);
    return () => clearInterval(timer);
  }, [waiting, clock, ready]);

  // the light in the room: the cover in front, or the song that plays while a page is open
  const lit = live ? (shelf?.items[front]?.art.src ?? track?.artwork) : track?.artwork;
  const palette = usePalette(lit ? artAt(lit, 180) : undefined);
  useEffect(() => {
    const [a, b] = lit ? forGlow(palette, 2) : [];
    sea.world?.light(room(a), room(b ?? a));
    clock.current.wake();
  }, [palette, lit, clock, ready]);

  // the song that plays comes back to the front, unless you're looking along the shelf
  const playingAt = shelf?.id === "playing" ? shelf.start : -1;
  useEffect(() => {
    if (playingAt < 0) return;
    const wait = COME_BACK_MS - (performance.now() - useSea.getState().movedAt);
    if (wait <= 0) return toFront("playing", playingAt, false);
    const timer = setTimeout(() => toFront("playing", playingAt, false), wait);
    return () => clearTimeout(timer);
  }, [playingAt, front, track?.id]);

  // ---- your hands ----
  useEffect(() => {
    const el = canvas.current;
    if (!el || !shelf) return;
    const count = shelf.items.length;
    const to = (index: number) => toFront(shelf.id, Math.max(0, Math.min(count - 1, index)));
    const now = () => useSea.getState().front[shelf.id] ?? shelf.start;
    const move = (e: PointerEvent) => {
      const { world } = sea;
      if (!world) return;
      world.sway((e.clientX / window.innerWidth - 0.5) * 2, -(e.clientY / window.innerHeight - 0.5) * 2);
      clock.current.pointer();
      if (!live) return;
      const h = hand.current;
      if (h) {
        const by = e.clientX - h.x;
        if (Math.abs(by) > 6) h.moved = true;
        if (h.moved) world.drag(h.along - by / DRAG);
        return;
      }
      const over = e.target === el ? world.hit(e.clientX, e.clientY) : -1;
      world.hover = over;
      if (over !== useSea.getState().hover) useSea.setState({ hover: over });
      el.style.cursor = over >= 0 ? "pointer" : "";
    };
    const down = (e: PointerEvent) => {
      if (!live || e.button !== 0) return;
      hand.current = { x: e.clientX, along: sea.world?.along ?? now(), moved: false };
      el.setPointerCapture(e.pointerId);
    };
    const up = (e: PointerEvent) => {
      const h = hand.current;
      hand.current = null;
      if (!h || !sea.world) return;
      if (h.moved) {
        const at = Math.round(h.along - (e.clientX - h.x) / DRAG);
        const index = Math.max(0, Math.min(count - 1, at));
        // the same cover again isn't a change, but the shelf still has to settle back on it
        sea.world.focusOn(index);
        return to(index);
      }
      const over = sea.world.hit(e.clientX, e.clientY);
      if (over >= 0) pickCover(shelf, over, usePlayer.getState().queue.items[usePlayer.getState().queue.index]?.track.id ?? null);
    };
    const gone = () => {
      hand.current = null;
      sea.world?.focusOn(now());
    };
    const leave = () => {
      if (sea.world) sea.world.hover = -1;
      useSea.setState({ hover: -1 });
      sea.world?.sway(0, 0);
    };
    const turn = (e: WheelEvent) => {
      if (!live) return;
      e.preventDefault();
      wheel.current += (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) / WHEEL;
      const by = Math.trunc(wheel.current);
      if (!by) return;
      wheel.current -= by;
      to(now() + Math.max(-3, Math.min(3, by)));
      clock.current.pointer();
    };
    const menu = (e: MouseEvent) => {
      const over = live ? (sea.world?.hit(e.clientX, e.clientY) ?? -1) : -1;
      const entries = shelf.items[over]?.menu?.();
      if (entries) openMenu(e as unknown as React.MouseEvent, entries);
    };
    window.addEventListener("pointermove", move);
    document.documentElement.addEventListener("pointerleave", leave);
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", gone);
    el.addEventListener("wheel", turn, { passive: false });
    el.addEventListener("contextmenu", menu);
    return () => {
      window.removeEventListener("pointermove", move);
      document.documentElement.removeEventListener("pointerleave", leave);
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", gone);
      el.removeEventListener("wheel", turn);
      el.removeEventListener("contextmenu", menu);
    };
  }, [shelf, live, clock]);

  return <canvas ref={canvas} aria-hidden data-no-flight data-sea className="absolute inset-0 size-full" />;
}
