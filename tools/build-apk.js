import { spawnSync } from "child_process";
import path from "path";
import { fileURLToPath } from "url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const javaHome = process.env.JAVA_HOME || "D:\\Applications\\Installations\\JDK 21.0.10_7";
const gradle = path.join(process.env.TEMP, "gradle-dist", "gradle-8.11.1", "bin", "gradle.bat");
const result = spawnSync(gradle, ["assembleRelease", "--no-daemon"], {
  cwd: path.join(root, "android"),
  stdio: "inherit",
  env: {
    ...process.env,
    JAVA_HOME: javaHome,
    ANDROID_HOME: path.join(process.env.LOCALAPPDATA, "Android", "Sdk"),
  },
  shell: true,
});

process.exit(result.status ?? 1);
