// Getting about in the app, for the smoke tests: the strip along the top, the menu behind its dots, and Home's shelves.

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
