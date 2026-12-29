#!/usr/bin/env node
// extension/scripts/bump-version.js
// Syncs manifest.json version from package.json.
// Usage: node extension/scripts/bump-version.js [patch|minor|major]
//        node extension/scripts/bump-version.js --set 1.2.3

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "../..");
const MANIFEST = path.resolve(__dirname, "../manifest.json");
const PACKAGE_JSON = path.resolve(ROOT, "frontend/package.json");

function bumpVersion(version, part) {
  const [major, minor, patch] = version.split(".").map(Number);
  if (part === "major") return `${major + 1}.0.0`;
  if (part === "minor") return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`; // default: patch
}

const manifest = JSON.parse(fs.readFileSync(MANIFEST, "utf8"));
const pkg = JSON.parse(fs.readFileSync(PACKAGE_JSON, "utf8"));

const args = process.argv.slice(2);
let newVersion;

if (args[0] === "--set" && args[1]) {
  // --set 1.2.3 — force a specific version
  newVersion = args[1];
} else if (args[0] === "--from-package") {
  // Use frontend package.json version directly
  newVersion = pkg.version;
} else {
  // Bump part (patch|minor|major), default patch
  const part = ["patch", "minor", "major"].includes(args[0]) ? args[0] : "patch";
  newVersion = bumpVersion(manifest.version, part);
}

// Validate semver-ish
if (!/^\d+\.\d+\.\d+/.test(newVersion)) {
  console.error(`Invalid version: ${newVersion}`);
  process.exit(1);
}

const oldVersion = manifest.version;
manifest.version = newVersion;

fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + "\n", "utf8");

// Also sync to frontend/package.json if --sync flag
if (args.includes("--sync")) {
  pkg.version = newVersion;
  fs.writeFileSync(PACKAGE_JSON, JSON.stringify(pkg, null, 2) + "\n", "utf8");
  console.log(`[bump-version] frontend/package.json → ${newVersion}`);
}

console.log(`[bump-version] manifest.json: ${oldVersion} → ${newVersion}`);
