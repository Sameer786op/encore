// Getting about in the app, for the smoke tests: the places along the top, the names in the Library, and Home's rows.

/** past the welcome screen of a copy that opens for the first time; true if there was one */
export async function skipWelcome(win) {
  const skip = win.getByRole("button", { name: "Skip", exact: true });
  await win.locator("footer").or(skip).first().waitFor();
  if (!(await skip.count())) return false;
  await skip.click();
  await win.waitForSelector("footer");
  return true;
}

/** some days YouTube cuts signed-out sessions off after the start of a song: nothing after that would say anything about Vyse Music, so the
 *  test ends here, to be run again with a new session */
export async function stopIfRefused(win) {
  const refused = await win.locator('[role="dialog"][aria-label="YouTube stopped this song"]').count();
  if (refused) throw new Error("YouTube refused this session's songs: run it again");
}

/** the page called `label`: a place along the top, or one of the names in the Library */
export async function goTo(win, label) {
  const place = (name) => win.locator(`nav[aria-label="Places"] button[aria-label="${name}"]`);
  if (await place(label).count()) return place(label).click();
  await place("Library").click();
  if (label === "Liked Songs") return win.locator("main").getByRole("button").filter({ hasText: "Liked Songs" }).first().click();
  await win.locator(`nav[aria-label="Yours"] button[aria-label="${label === "Import" ? "Bring in your music" : label}"]`).click();
}

/** a part of Settings, by its name in the list there */
export async function goToSettings(win, part) {
  await goTo(win, "Settings");
  await win.locator('nav[aria-label="Parts of Settings"]').getByRole("button", { name: part, exact: true }).click();
}

export async function goToPlaylist(win, name) {
  await goTo(win, "Library");
  await win.locator("main").getByRole("button").filter({ hasText: name }).first().click();
}

/** one of Home's rows */
export const row = (win, name) => win.locator(`main section[aria-label="${name}"]`);

/** the page behind a card in one of Home's rows, which may have run off the side */
export async function openCard(win, name, title) {
  const card = row(win, name).getByRole("button").filter({ hasText: title }).first();
  await card.waitFor({ state: "attached" });
  await card.evaluate((el) => el.click());
}
