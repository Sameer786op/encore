// Builds the Windows installer and publishes it as a GitHub release, which is
// where installed copies of Vyse Music look for updates.
//
//   npm version patch   (or minor / major) to raise the version first
//   npm run release
//
// Needs the GitHub CLI, signed in: gh auth login

import { execFileSync, execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const tag = `v${version}`;

function gh() {
  const installed = "C:\\Program Files\\GitHub CLI\\gh.exe";
  try {
    execFileSync("gh", ["--version"], { stdio: "ignore" });
    return "gh";
  } catch {
    if (existsSync(installed)) return installed;
    throw new Error("The GitHub CLI isn't installed. Get it with: winget install --id GitHub.cli");
  }
}

function run(file, args) {
  return execFileSync(file, args, { cwd: root, stdio: "inherit" });
}

// npx is a .cmd script on Windows, which only starts through a shell
function npx(command) {
  return execSync(`npx ${command}`, { cwd: root, stdio: "inherit" });
}

const cli = gh();
execFileSync(cli, ["auth", "status"], { stdio: "ignore" });

// the release is made from what's on GitHub, so everything has to be committed
if (execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).trim()) {
  console.error("Commit your changes first, then run this again.");
  process.exit(1);
}

let exists = true;
try {
  execFileSync(cli, ["release", "view", tag], { cwd: root, stdio: "ignore" });
} catch {
  exists = false;
}
if (exists) {
  console.error(`${tag} is already released. Raise the version first, e.g. npm version patch`);
  process.exit(1);
}

// a copy can come with a Spotify app built in; its Client ID lives in .env.local (never committed)
const envLocal = join(root, ".env.local");
const env = existsSync(envLocal) ? readFileSync(envLocal, "utf8") : "";
const spotifyId = /^MAIN_VITE_SPOTIFY_CLIENT_ID=\s*([0-9a-f]{32})\s*$/im.exec(env)?.[1];
if (!spotifyId) {
  console.warn("No Spotify Client ID in .env.local (MAIN_VITE_SPOTIFY_CLIENT_ID=...): this build can only connect Spotify through someone's own Spotify app.");
}
if (!/^MAIN_VITE_GOOGLE_CLIENT_ID=\s*\d+-[\w-]+\.apps\.googleusercontent\.com\s*$/m.test(env)) {
  console.warn("No Google client ID in .env.local (MAIN_VITE_GOOGLE_CLIENT_ID=...): this build has no Sign in with Google.");
}

console.log(`Building Vyse Music ${version}…`);
npx("electron-vite build");
npx("electron-builder --win --publish never");

const files = [`Vyse-Music-Setup-${version}.exe`, `Vyse-Music-Setup-${version}.exe.blockmap`, "latest.yml"].map((f) => join(root, "release", f));
for (const f of files) if (!existsSync(f)) throw new Error(`Missing ${f}`);
if (!readFileSync(files[2], "utf8").includes(`version: ${version}`)) throw new Error("release/latest.yml is for a different version");

console.log(`Publishing ${tag}…`);
run("git", ["push", "--follow-tags"]);
run(cli, ["release", "create", tag, ...files, "--title", `Vyse Music ${version}`, "--generate-notes"]);
console.log(`Done. Installed copies pick up ${version} the next time they're opened, or within an hour.`);
