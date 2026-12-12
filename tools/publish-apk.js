import { copyFileSync, existsSync, mkdirSync, statSync } from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const apk = path.join(root, "android", "app", "build", "outputs", "apk", "release", "app-release.apk");

if (!existsSync(apk)) {
  console.error("Build the app first: npm run apk:build");
  process.exit(1);
}

const downloads = path.join(os.homedir(), "Downloads", "TownshipCalc.apk");
const distDir = path.join(root, "dist");
mkdirSync(distDir, { recursive: true });
const dist = path.join(distDir, "TownshipCalc.apk");

copyFileSync(apk, downloads);
copyFileSync(apk, dist);

const mb = (statSync(downloads).size / 1024 / 1024).toFixed(1);
console.log(`TownshipCalc.apk (${mb} MB)`);
console.log("Install this over Township Calc. The same signing key and a higher version code update the app and keep the town.");
console.log(downloads);
console.log(dist);
