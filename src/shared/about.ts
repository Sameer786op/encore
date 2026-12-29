// Who makes Vyse Music and how to reach them, as the About, Contact and Feedback pages say it.

export const MAKER = "Sameer";
export const CONTACT_EMAIL = "sameerrao786op@gmail.com";
export const WEBSITE = "https://sameer786op.github.io/encore/";
export const SOURCE_CODE = "https://github.com/Sameer786op/encore";
export const ISSUES = `${SOURCE_CODE}/issues`;
export const RELEASES = `${SOURCE_CODE}/releases`;

/** which copy this is, for the end of a message */
export interface AppAbout {
  version: string;
  /** "Windows 11 (build 26320)" */
  system: string;
}

/** Windows' own name from what it reports, such as 10.0.26320: Windows 11 still calls itself 10 there */
export function windowsName(release: string): string {
  const build = Number(release.split(".")[2]);
  return build ? `Windows ${build >= 22000 ? 11 : 10} (build ${build})` : "Windows";
}
