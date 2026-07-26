import { mkdir, readFile, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { WorkLouderRPC } from "./worklouder-rpc.mjs";

const projectDirectory = path.dirname(fileURLToPath(import.meta.url));
const backupDirectory = path.join(projectDirectory, "backups");
const restoreIndex = process.argv.indexOf("--restore");
const dryRun = process.argv.includes("--dry-run");

try {
  execFileSync("pgrep", ["-x", "input"], { stdio: "ignore" });
  throw new Error(
    "Quit Work Louder Input before configuring the joystick; Input will " +
      "otherwise overwrite JOYSTICK mode with its cached RADIAL mapping.",
  );
} catch (error) {
  if (error?.status === undefined) throw error;
}

const rpc = new WorkLouderRPC({ transport: "wired" });
await rpc.open();

try {
  let nextContents;

  if (restoreIndex >= 0) {
    const restorePath = process.argv[restoreIndex + 1];
    if (!restorePath) throw new Error("--restore requires a backup JSON path.");
    nextContents = await readFile(path.resolve(restorePath));
    JSON.parse(nextContents.toString("utf8"));
    console.log(`Prepared restore from ${path.resolve(restorePath)}`);
  } else {
    const currentContents = await rpc.readFile("keymap.json");
    const keymap = JSON.parse(currentContents.toString("utf8"));
    const status = await rpc.call("device.status");
    const profile = keymap.profiles.find(
      (candidate) => candidate.id === keymap.activeProfileId,
    );
    if (!profile) throw new Error("The active profile was not found in keymap.json.");

    // Firmware reports layers as 1-based values; the JSON array is zero-based.
    const layerIndex = Math.max(0, (status.layer_index ?? 1) - 1);
    const layer = profile.layers[layerIndex];
    if (!layer) {
      throw new Error(`The active layer index ${layerIndex} was not found.`);
    }

    await mkdir(backupDirectory, { recursive: true });
    const stamp = new Date().toISOString().replaceAll(":", "-");
    const backupPath = path.join(backupDirectory, `keymap-${stamp}.json`);
    await writeFile(backupPath, currentContents);

    layer.layout.joystick = {
      type: "RADIAL",
      sectors: [
        { k: "KC_NONE", a1: 0.1875, a2: 0.3125 },
        { k: "KC_NONE", a1: 0.3125, a2: 0.1875 },
      ],
    };
    nextContents = Buffer.from(JSON.stringify(keymap));

    console.log(`Backed up the device keymap to ${backupPath}`);
    console.log(
      `Prepared profile "${profile.name}", layer "${layer.name}" for ` +
        "RADIAL streaming with no-op sectors.",
    );
  }

  if (dryRun) {
    console.log("Dry run complete; the device was not changed.");
  } else {
    await rpc.writeFile("keymap.json", nextContents);
    const verifiedContents = await rpc.readFile("keymap.json");
    if (!verifiedContents.equals(nextContents)) {
      throw new Error("Device verification failed after writing keymap.json.");
    }
    console.log("Device keymap updated and verified.");
  }
} finally {
  await rpc.close();
}
