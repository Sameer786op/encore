// End-to-end test of Phase 3 against the real services: the audio graph,
// lyrics, the full-screen player, equalizer, Spatial Audio and 8D, crossfade,
// gapless playback, volume levelling and the mini player. Run `npm run build` first.
// Usage: npm run smoke:player   (SMOKE_SHOTS=<folder> saves screenshots,
// SMOKE_EXE=release/win-unpacked/Encore.exe tests the packaged app)
import { _electron as electron } from "playwright-core";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { skipWelcome, stopIfRefused } from "./nav.mjs";

const shots = process.env.SMOKE_SHOTS;
const profile = mkdtempSync(join(tmpdir(), "encore-smoke-player-"));
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};

let app;
let win;
const shot = async (page, name) => shots && (await page.screenshot({ path: join(shots, `${name}.png`) }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const state = () =>
  win.evaluate(() => {
    const seek = document.querySelector('footer [role="slider"][aria-label="Seek"]');
    const queue = JSON.parse(localStorage.getItem("encore.player.v1") ?? "{}").queue;
    return {
      // songs can share a title, so the queue position tells them apart
      index: queue?.index ?? -1,
      title: navigator.mediaSession.metadata?.title ?? "",
      playing: !!document.querySelector('footer button[aria-label="Pause"]'),
      position: Number(seek?.getAttribute("aria-valuenow") ?? 0),
      duration: Number(seek?.getAttribute("aria-valuemax") ?? 0),
    };
  });

/** click the visible seek bar (the full-screen one when it's open) so this many seconds are left */
async function seekToRemaining(seconds) {
  const { duration } = await state();
  const slider = win.locator('[role="slider"][aria-label="Seek"]').locator("visible=true").last();
  const box = await slider.boundingBox();
  await win.mouse.click(box.x + ((duration - seconds) / duration) * box.width, box.y + box.height / 2);
}

try {
  const target = process.env.SMOKE_EXE ? { executablePath: process.env.SMOKE_EXE, args: [] } : { args: [process.env.SMOKE_APP ?? "."], cwd: process.cwd() };
  app = await electron.launch({ ...target, env: { ...process.env, ENCORE_USER_DATA: profile } });
  win = await app.firstWindow();
  // the window opens over whatever is on screen: let real clicks pass through it
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.setIgnoreMouseEvents(true)));
  // and quietly: the sound still runs through the whole graph (the analyser hears it), just not out of the speakers.
  // SMOKE_SOUND=1 plays it out loud
  if (!process.env.SMOKE_SOUND) await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.webContents.setAudioMuted(true)));
  const errors = [];
  win.on("pageerror", (e) => errors.push(e.message));
  // remember every message the app shows, to tell a deliberate skip from a bug
  const toasts = new Set();
  const watchToasts = setInterval(
    () =>
      win
        .evaluate(() => [...document.querySelectorAll("[aria-live=polite] span")].map((x) => x.textContent ?? ""))
        .then((list) => list.forEach((t) => t && toasts.add(t)))
        .catch(() => undefined),
    400,
  );
  /** moved on by one song, or by more only because a song couldn't play */
  const advanced = (before, after) =>
    after.index === before.index + 1 || (after.index > before.index && [...toasts].some((t) => t.startsWith("Couldn't play")));
  await skipWelcome(win);
  await win.waitForSelector("h1");

  // play a well-known song with time-synced lyrics
  await win.keyboard.press("Control+k");
  await win.keyboard.type("blinding lights the weeknd");
  await win.keyboard.press("Enter");
  await win.waitForSelector('[role="row"]', { timeout: 45000 });
  const rowTitles = await win.locator('[role="row"] .truncate').allInnerTexts();
  const index = Math.max(0, rowTitles.findIndex((t) => t.trim() === "Blinding Lights"));
  await win.locator('[role="row"]').nth(Math.floor(index / 2)).dblclick();
  await sleep(6000);
  let s = await state();
  await stopIfRefused(win);
  check("the song plays through the new audio engine", s.playing && s.position > 1, `"${s.title}" at ${s.position}s`);

  // full-screen player: sound reaches the analyser, lyrics appear and follow the song
  await win.keyboard.press("l");
  await win.waitForSelector('[aria-label="Now playing"]', { timeout: 10000 });
  await win.waitForFunction(() => document.querySelector('[aria-label="Now playing"]')?.textContent?.includes("Lyrics from"), null, { timeout: 30000 });
  await sleep(2500);
  // the full-screen player's stage reads the analyser (so does the flowing background, when it's on)
  const energy = await win.evaluate(() => Number(document.querySelector('[aria-label="Now playing"] [data-energy]')?.dataset.energy ?? 0));
  check("real sound flows through the equalizer and visuals", energy > 0.02, `bass energy ${energy}`);
  const lyricInfo = await win.evaluate(() => {
    const view = document.querySelector('[aria-label="Now playing"]');
    return { source: view?.textContent?.match(/Lyrics from ([A-Za-z ]+)/)?.[1], lines: view?.querySelectorAll("button.font-display").length ?? 0 };
  });
  check("time-synced lyrics load", lyricInfo.lines > 10 && /LRCLIB|YouTube/.test(lyricInfo.source ?? ""), JSON.stringify(lyricInfo));
  await seekToRemaining((await state()).duration - 70);
  await sleep(2500);
  const activeAt70 = await win.evaluate(() => [...document.querySelectorAll('[aria-label="Now playing"] button.font-display')].find((b) => b.className.includes("opacity-100"))?.textContent);
  // the line's length only: a song's words never go in test output
  check("the highlighted line follows the song", !!activeAt70 && activeAt70.length > 2, `at ~70s: a line of ${activeAt70?.length ?? 0} characters`);
  await shot(win, "p3-01-fullscreen-lyrics");
  await win.keyboard.press("Escape");
  await sleep(600);

  // equalizer: turning on a preset keeps the music going
  await win.keyboard.press("Control+,");
  const part = (name) => win.locator('nav[aria-label="Parts of Settings"]').getByRole("button", { name, exact: true }).click();
  await part("Sound");
  await win.waitForSelector("text=Equalizer");
  await win.getByRole("button", { name: "Bass boost" }).click();
  await sleep(2500);
  s = await state();
  const eq = await win.evaluate(() => JSON.parse(localStorage.getItem("encore.settings.v1") ?? "{}").eq);
  check("an equalizer preset applies without interrupting playback", s.playing && eq?.enabled && eq?.preset === "Bass boost", `preset ${eq?.preset}, preamp ${eq?.preamp}`);
  await shot(win, "p3-02-settings");

  // Spatial Audio and 8D: each switches in without stopping the song, and 8D's speed and Pure sound apply
  const space = () => win.evaluate(() => ({ mode: document.documentElement.dataset.space, saved: JSON.parse(localStorage.getItem("encore.settings.v1") ?? "{}").space }));
  let at = (await state()).position;
  await win.getByRole("radiogroup", { name: "Spatial sound" }).getByRole("radio", { name: "Spatial Audio" }).click();
  await sleep(2500);
  s = await state();
  let sp = await space();
  check("Spatial Audio switches in while the song plays", sp.mode === "spatial" && sp.saved?.mode === "spatial" && s.playing && s.position > at + 1, `${sp.mode}, ${at}s → ${s.position}s`);
  at = s.position;
  await win.getByRole("radiogroup", { name: "Spatial sound" }).getByRole("radio", { name: "8D", exact: true }).click();
  await win.getByRole("radiogroup", { name: "8D speed" }).getByRole("radio", { name: "Fast" }).click();
  await sleep(2500);
  s = await state();
  sp = await space();
  const barSays8d = await win.evaluate(() => !!document.querySelector('footer button[aria-label*="8D, fast"]'));
  check("8D circles at the chosen speed and the player bar says so", sp.mode === "8d" && sp.saved?.speed === "fast" && barSays8d && s.playing && s.position > at + 1, `${sp.mode} ${sp.saved?.speed}, bar ${barSays8d}`);
  const pureBefore = await win.evaluate(() => JSON.parse(localStorage.getItem("encore.settings.v1") ?? "{}").pureSound === true);
  if (!pureBefore) await win.getByRole("switch", { name: "Pure sound" }).first().click();
  await sleep(1500);
  at = (await state()).position;
  await sleep(2500);
  s = await state();
  const underPure = (await space()).mode;
  if (!pureBefore) await win.getByRole("switch", { name: "Pure sound" }).first().click();
  check("8D keeps going with Pure sound on", underPure === "8d" && s.playing && s.position > at + 1, `${underPure}, ${at}s → ${s.position}s`);
  at = (await state()).position;
  await win.getByRole("radiogroup", { name: "Spatial sound" }).getByRole("radio", { name: "8D + Spatial" }).click();
  await sleep(2500);
  s = await state();
  sp = await space();
  const barSaysBoth = await win.evaluate(() => !!document.querySelector('footer button[aria-label*="8D + Spatial, fast"]'));
  check("8D and Spatial Audio go on together", sp.mode === "both" && sp.saved?.mode === "both" && barSaysBoth && s.playing && s.position > at + 1, `${sp.mode}, bar ${barSaysBoth}`);
  await win.getByRole("radiogroup", { name: "Spatial sound" }).getByRole("radio", { name: "Off", exact: true }).click();
  await sleep(800);
  check("spatial sound switches off again", (await space()).mode === "off");

  // crossfade: set 4 seconds, then let a song run into the next one
  await part("Playback");
  await win.locator('input[aria-label="Crossfade length"]').fill("4");
  await sleep(300);
  const crossfade = await win.evaluate(() => JSON.parse(localStorage.getItem("encore.settings.v1") ?? "{}").crossfadeSeconds);
  const before = await state();
  await seekToRemaining(9);
  await sleep(7500);
  s = await state();
  await stopIfRefused(win);
  check(
    "songs crossfade into the next one",
    crossfade === 4 && advanced(before, s) && s.playing && s.position < 6,
    `${crossfade}s fade; #${before.index} "${before.title}" -> #${s.index} "${s.title}" at ${s.position}s`,
  );

  // gapless: no fade, the next song is ready and starts right as this one ends
  // (Smart transitions off for this: it rightly moves on early through a silent ending; it has its own test)
  const smart = win.locator('[role="switch"][aria-label="Smart transitions"]');
  if ((await smart.getAttribute("aria-checked")) === "true") await smart.click();
  await win.locator('input[aria-label="Crossfade length"]').fill("0");
  await sleep(300);
  const beforeGapless = await state();
  await seekToRemaining(4);
  await sleep(6500);
  s = await state();
  await stopIfRefused(win);
  check(
    "with crossfade off the next song follows straight on",
    advanced(beforeGapless, s) && s.playing && s.position < 5,
    `#${beforeGapless.index} -> #${s.index} "${s.title}" at ${s.position}s`,
  );

  // volume levelling: the main process reports this song's loudness
  const db = await win.evaluate(async () => {
    const id = await new Promise((resolve) => {
      const item = JSON.parse(localStorage.getItem("encore.player.v1") ?? "{}").queue;
      resolve(item?.items?.[item.index]?.track?.id);
    });
    return id ? window.encore.catalog.loudness(id) : null;
  });
  check("volume levelling knows how loud the song is", typeof db === "number", `${db} dB`);

  // mini player
  const windowsBefore = app.windows().length;
  await win.locator('footer button[aria-label^="More"]').click();
  await win.getByRole("menuitem", { name: "Mini player" }).click();
  let mini = null;
  for (let i = 0; i < 20 && !mini; i++) {
    await sleep(500);
    mini = app.windows().find((w) => w.url().includes("#mini")) ?? null;
  }
  check("the mini player opens in its own window", !!mini && app.windows().length > windowsBefore);
  if (mini) {
    await mini.waitForFunction(() => document.body.textContent && !document.body.textContent.includes("Nothing playing"), null, { timeout: 15000 });
    const miniTitle = await mini.evaluate(() => document.querySelector(".truncate")?.textContent);
    s = await state();
    check("the mini player shows the current song", miniTitle === s.title, `"${miniTitle}"`);
    await shot(mini, "p3-03-mini");
    await mini.getByRole("button", { name: "Pause", exact: true }).click();
    await sleep(1500);
    const paused = !(await state()).playing;
    await mini.getByRole("button", { name: "Play", exact: true }).click();
    await sleep(2500);
    const resumed = (await state()).playing;
    check("its buttons control the main player", paused && resumed, `paused ${paused}, resumed ${resumed}`);
    await mini.getByRole("button", { name: "Close mini player" }).click({ force: true });
    await sleep(800);
    const visible = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isVisible()).length);
    check("closing it leaves just the main window", visible === 1, `${visible} visible`);
  }

  // Discord without an application id stays quiet and says why
  const discord = await win.evaluate(() => window.encore.discord.status());
  check("Discord stays off until it's set up", discord.state === "off", discord.state);

  check("no uncaught errors in the window", errors.length === 0, errors.slice(0, 2).join(" | "));
  clearInterval(watchToasts);
  if (toasts.size) console.log(`  messages shown: ${[...toasts].join(" | ")}`);
} catch (error) {
  console.error(error);
  results.push({ name: "script finished", ok: false });
  if (shots && win) await win.screenshot({ path: join(shots, "p3-failure.png") }).catch(() => undefined);
} finally {
  if (app) await app.close().catch(() => undefined);
  await sleep(1000);
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
