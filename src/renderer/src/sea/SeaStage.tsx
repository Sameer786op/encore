import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useDoor } from "@/accounts/door";
import { useNav } from "@/nav/store";
import { useCurrentTrack, usePlayer } from "@/player/store";
import { useSettings } from "@/settings/store";
import { seaFailed } from "@/ui/appearance";
import { useView } from "@/ui/view";
import { useWindowSize } from "@/ui/windowSize";
import { cn } from "@/lib/cn";
import { artAt } from "@/lib/art";
import { bassMeter } from "@/visuals/gl";
import { useLiquid } from "@/visuals/liquid/LiquidLayer";
import { liquidLook, onLiquid, type Colour } from "@/visuals/liquid/painter";
import { forGlow } from "@/visuals/palette";
import { usePalette } from "@/visuals/usePalette";
import { songArt } from "./art";
import { BeatFinder } from "./beat";
import { heroHeight, sea, useSea } from "./store";
import { World, type Thing } from "./world";

// The canvas of the lava lake behind the whole app, and its clock. It's in sight at the top of Home, in the full-screen player and behind
// the welcome screen, and isn't drawn anywhere else. It draws as often as there's something to see: at the screen's own
// rate while anything moves, 60 times a second while music plays on Home, half that when another app is in front, and
// not at all once the music has stopped and the lava has come to rest.

/** the queue's width with its gaps (QueuePanel) */
export const QUEUE_SPACE = 352 + 20;
/** how far the lake takes to fade into Home's rows */
const SHORE = 34;
/** while the welcome screen waits for a sign-in, a ring runs out over the sea this often */
const WAITING_MS = 1900;

/** whether any of it can be seen */
function inSight(): boolean {
  if (useView.getState().fullscreen || useDoor.getState().door !== "shut") return true;
  return useNav.getState().route.name === "home" && !useSea.getState().under;
}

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
      const dpr = window.devicePixelRatio || 1;
      const scale = Math.min(lighter.current ? Math.min(dpr, 1) * 0.8 : Math.min(dpr, 2), 2560 / window.innerWidth) * sharp;
      world.resize(window.innerWidth, window.innerHeight, scale);
      wake();
    };
    const fail = (error: unknown) => {
      console.warn("No lake on this computer:", error);
      cancelAnimationFrame(frame);
      frame = 0;
      useSea.setState({ on: false });
      seaFailed();
    };
    const tick = (now: number) => {
      if (!inSight()) return void (frame = 0);
      frame = requestAnimationFrame(tick);
      try {
        // the graphics card is still getting it ready
        if (!world.ready) return;
      } catch (error) {
        return fail(error);
      }
      const since = now - last;
      const playing = usePlayer.getState().status === "playing" && !still.matches;
      const front = !useView.getState().fullscreen;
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
      if (frame || document.hidden || !inSight()) return;
      last = drew = performance.now();
      frame = requestAnimationFrame(tick);
    };
    try {
      world = new World(el, wake);
    } catch (error) {
      return void fail(error);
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
      const { lava, page, light: day } = liquidLook();
      const { background, wallpaper } = useSettings.getState();
      world.look = { lava, page, light: day, clear: background === "artwork" || (background === "wallpaper" && !!wallpaper.url) };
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
      onLiquid(look),
      useSettings.subscribe((s, before) => {
        if (s.background !== before.background || s.wallpaper !== before.wallpaper) look();
        if (s.sea !== before.sea) setTimeout(measure, 0);
      }),
      usePlayer.subscribe((s, before) => {
        if (s.status !== before.status) wake();
      }),
      useView.subscribe(measure),
      useNav.subscribe(measure),
      useSea.subscribe(wake),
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

export function SeaStage() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { clock, ready } = useWorld(canvas);
  const offer = useSea((s) => s.offer);
  const track = useCurrentTrack() ?? offer;
  const fullscreen = useView((s) => s.fullscreen);
  const spot = useSea((s) => s.spots[s.spots.length - 1]?.spot ?? null);
  const singing = usePlayer((s) => !!s.karaoke) && fullscreen;
  const { height } = useWindowSize();
  const home = useNav((s) => s.route.name === "home");
  const under = useSea((s) => s.under);
  const inside = useDoor((s) => s.door === "shut");
  const seen = fullscreen || !inside || (home && !under);
  const hero = home && inside && !fullscreen ? heroHeight(height) : 0;

  // ---- what stands there ----
  const thing: Thing | null = track ? { key: `song:${track.id}`, art: songArt(track.artwork) } : null;
  useLayoutEffect(() => {
    sea.world?.play(thing, thing?.key ?? "");
    clock.current.wake();
  }, [track?.id, track?.artwork, ready]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    // karaoke has no cover, though a page underneath may still be keeping a place for it
    sea.world?.stand(singing ? null : spot);
    clock.current.wake();
  }, [spot, singing, clock, ready]);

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

  // the light in the room is the playing cover's
  const lit = track?.artwork;
  const palette = usePalette(lit ? artAt(lit, 180) : undefined);
  useEffect(() => {
    const [a, b] = lit ? forGlow(palette, 2) : [];
    sea.world?.light(room(a), room(b ?? a));
    clock.current.wake();
  }, [palette, lit, clock, ready]);

  // the camera leans a little after the pointer
  useEffect(() => {
    const move = (e: PointerEvent) => {
      sea.world?.sway((e.clientX / window.innerWidth - 0.5) * 2, -(e.clientY / window.innerHeight - 0.5) * 2);
      clock.current.pointer();
    };
    const leave = () => sea.world?.sway(0, 0);
    window.addEventListener("pointermove", move);
    document.documentElement.addEventListener("pointerleave", leave);
    return () => {
      window.removeEventListener("pointermove", move);
      document.documentElement.removeEventListener("pointerleave", leave);
    };
  }, [clock]);

  // on Home it's the top of the page, and fades into the plain ground the rows lie on
  useLayoutEffect(() => {
    if (sea.world) sea.world.clip = hero;
    clock.current.wake();
  }, [hero, clock, ready]);

  return <canvas ref={canvas} aria-hidden data-sea className={cn("absolute inset-0 size-full", !seen && "invisible")} style={{ maskImage: hero ? `linear-gradient(#000 ${hero - SHORE}px, transparent ${hero}px)` : undefined }} />;
}
