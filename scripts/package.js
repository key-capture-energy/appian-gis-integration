/**
 * package.js
 *
 * Zips the built dist/ folder into a deployable Appian Component Plugin:
 *
 *   appian-gis-poc-<version>.zip
 *   ├── appian-component-plugin.xml
 *   └── arcgisEnterpriseMap/...
 *
 * Run after `npm run build`. The resulting zip is what you upload via Appian Admin
 * Console > Plug-ins (or drop into <APPIAN_HOME>/_admin/plugins/ on a self-managed
 * instance).
 *
 * Uses Node's built-in zip via the `archiver`-free approach: we shell out to the
 * platform zip if available, else instruct the user. Kept dependency-light on purpose.
 */

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const root = path.resolve(__dirname, "..");
const dist = path.join(root, "dist");
const pkg = require(path.join(root, "package.json"));
const outName = `${pkg.name}-${pkg.version}.zip`;
const outPath = path.join(root, outName);

if (!fs.existsSync(dist)) {
  console.error("dist/ not found. Run `npm run build` first.");
  process.exit(1);
}

if (fs.existsSync(outPath)) {
  fs.rmSync(outPath);
}

try {
  if (process.platform === "win32") {
    // PowerShell Compress-Archive zips the *contents* of dist with the right roots.
    execFileSync(
      "powershell",
      [
        "-NoProfile",
        "-Command",
        `Compress-Archive -Path '${path.join(dist, "*")}' -DestinationPath '${outPath}'`,
      ],
      { stdio: "inherit" }
    );
  } else {
    // zip -r from inside dist so paths are relative to the zip root.
    execFileSync("zip", ["-r", outPath, "."], { cwd: dist, stdio: "inherit" });
  }
  console.log(`\nPackaged Appian plugin: ${outName}`);
} catch (err) {
  console.error("Packaging failed:", err.message);
  console.error("Manually zip the CONTENTS of dist/ so the manifest sits at the zip root.");
  process.exit(1);
}
