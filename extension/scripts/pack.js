#!/usr/bin/env node
// extension/scripts/pack.js
// Zips the extension for Chrome Web Store / sideloading.
// Usage: node extension/scripts/pack.js [output-dir]
// Output: extension-1.0.0.zip in ./dist/ (or specified dir)

const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
const version = manifest.version;

const outDir = process.argv[2] ? path.resolve(process.argv[2]) : path.resolve(ROOT, "..", "dist");
if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

const outFile = path.join(outDir, `extension-${version}.zip`);

// Files and dirs to include (relative to extension root)
const INCLUDE = [
  "manifest.json",
  "background.js",
  "content.js",
  "popup.html",
  "popup.js",
  "popup.css",
  "options.html",
  "options.js",
  "options.css",
  "icons",
  "data",
];

// Build zip using system zip command (available on macOS/Linux/WSL)
const items = INCLUDE.filter((f) => fs.existsSync(path.join(ROOT, f))).join(" ");
const cmd = `cd "${ROOT}" && zip -r "${outFile}" ${items}`;

try {
  execSync(cmd, { stdio: "inherit" });
  const stat = fs.statSync(outFile);
  const kb = (stat.size / 1024).toFixed(1);
  console.log(`[pack] Created ${outFile} (${kb} KB) — v${version}`);
} catch (e) {
  console.error("[pack] zip failed:", e.message);
  process.exit(1);
}
