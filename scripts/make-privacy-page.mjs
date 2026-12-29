// Makes docs/privacy.html, the home page's copy of PRIVACY.md. Run it after changing the policy: node scripts/make-privacy-page.mjs
import { readFileSync, writeFileSync } from "node:fs";

const inline = (text) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\[([^\]]+)\]\(((?:https|mailto):[^)]+)\)/g, '<a href="$2">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
const body = readFileSync("PRIVACY.md", "utf8")
  .replace(/\r\n/g, "\n")
  .trim()
  .split(/\n{2,}/)
  .map((block) => {
    if (block.startsWith("## ")) return `<h2>${inline(block.slice(3))}</h2>`;
    if (block.startsWith("# ")) return `<h1>${inline(block.slice(2))}</h1>`;
    if (block.startsWith("- ")) return `<ul>\n${block.split("\n").map((line) => `        <li>${inline(line.slice(2))}</li>`).join("\n")}\n      </ul>`;
    if (/^\*[^*].*\*$/.test(block)) return `<p class="date">${inline(block.slice(1, -1))}</p>`;
    return `<p>${inline(block)}</p>`;
  })
  .map((html) => `      ${html}`)
  .join("\n");
writeFileSync(
  "docs/privacy.html",
  `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Vyse Music privacy policy</title>
    <meta name="theme-color" content="#0c0506" />
    <link rel="icon" href="site/icon.png" />
    <link rel="stylesheet" href="site/page.css" />
  </head>
  <body>
    <main class="policy">
      <header><a href="./"><img src="site/icon.png" width="36" height="36" alt="" />Vyse Music</a></header>
${body}
    </main>
  </body>
</html>
`,
);
