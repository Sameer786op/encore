// Getting about in the app, for the smoke tests: the strip along the top, the menu behind its dots, and Home's shelves.

/** past the welcome screen of a copy that opens for the first time; true if there was one */
export async function skipWelcome(win) {
  const skip = win.getByRole("button", { name: "Skip", exact: true });
  await win.locator("footer").or(skip).first().waitFor();
  if (!(await skip.count())) return false;
  await skip.click();
  await win.waitForSelector("footer");
  return true;
}

/** YouTube cuts about half of all signed-out sessions off after the start of a song. Its own player takes over then, but that one notices the
 *  robot these tests drive the window with and stops too: nothing after that would say anything about Vyse Music, so the test ends here, to be
 *  run again with a new session */
export async function stopIfRefused(win) {
  const refused = await win.locator(`section[aria-label="YouTube's player"], [role="dialog"][aria-label="YouTube stopped this song"]`).count();
  if (refused) throw new Error("YouTube refused this session's songs: run it again");
}

/** the page called `label`, from the strip or from the menu behind the dots */
export async function goTo(win, label) {
  const place = win.locator(`nav button[aria-label="${label}"]`);
  if (await place.count()) return place.click();
  await win.locator('nav button[aria-label="More"]').click();
  // some carry a count after the name
  await win.getByRole("menuitem", { name: new RegExp(`^${label}( \\(|$)`) }).click();
}

export async function goToPlaylist(win, name) {
  await win.locator('nav button[aria-label="More"]').click();
  await win.getByRole("menuitem", { name: "Playlists" }).click();
  await win.getByRole("menuitem", { name, exact: true }).click();
}

/** one of Home's shelves; its name may have run off the side by now, which a real click can't reach */
export const toShelf = (win, shelf) => win.getByRole("tab", { name: shelf, exact: true }).evaluate((tab) => tab.click());

/** the page behind a cover on one of Home's shelves: goes to the shelf, brings the cover to the front, and opens it */
export async function openCover(win, shelf, title) {
  await toShelf(win, shelf);
  const open = win.getByRole("button", { name: `Open ${title}`, exact: true });
  await win.waitForTimeout(400);
  if (!(await open.count())) await win.getByRole("list", { name: shelf }).getByRole("button").filter({ hasText: title }).first().evaluate((b) => b.click());
  await open.click();
}
