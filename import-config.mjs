import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { WorkLouderRPC } from "./worklouder-rpc.mjs";

if (!process.argv.includes("--yes")) {
  throw new Error(
    "Import overwrites the device keymap. Re-run with `npm run import-config -- --yes`.",
  );
}

try {
  execFileSync("pgrep", ["-x", "input"], { stdio: "ignore" });
  throw new Error("Quit Work Louder Input before importing the device configuration.");
} catch (error) {
  if (error?.status === undefined) throw error;
}

const projectDirectory = path.dirname(fileURLToPath(import.meta.url));
const fromIndex = process.argv.indexOf("--from");
const fromPath = fromIndex >= 0 ? process.argv[fromIndex + 1] : "private-config";
if (!fromPath) throw new Error("--from requires a configuration directory.");
const configDirectory = path.resolve(projectDirectory, fromPath);
const backupDirectory = path.join(projectDirectory, "backups");
const keymapContents = await readFile(path.join(configDirectory, "keymap.json"));
const smartActionsContents = await readFile(
  path.join(configDirectory, "smart_actions.json"),
);
JSON.parse(keymapContents.toString("utf8"));
JSON.parse(smartActionsContents.toString("utf8"));

const rpc = new WorkLouderRPC({ transport: "wired" });
await rpc.open();

try {
  const currentKeymap = await rpc.readFile("keymap.json");
  const currentSmartActions = await rpc.readFile("smart_actions.json");
  await mkdir(backupDirectory, { recursive: true });
  const stamp = new Date().toISOString().replaceAll(":", "-");
  await writeFile(
    path.join(backupDirectory, `keymap-before-import-${stamp}.json`),
    currentKeymap,
  );
  await writeFile(
    path.join(backupDirectory, `smart-actions-before-import-${stamp}.json`),
    currentSmartActions,
  );

  await rpc.writeFile("smart_actions.json", smartActionsContents);
  await rpc.writeFile("keymap.json", keymapContents);

  const verifiedKeymap = await rpc.readFile("keymap.json");
  const verifiedSmartActions = await rpc.readFile("smart_actions.json");
  if (
    JSON.stringify(JSON.parse(verifiedKeymap.toString("utf8"))) !==
      JSON.stringify(JSON.parse(keymapContents.toString("utf8"))) ||
    JSON.stringify(JSON.parse(verifiedSmartActions.toString("utf8"))) !==
      JSON.stringify(JSON.parse(smartActionsContents.toString("utf8")))
  ) {
    throw new Error("Device verification failed after importing configuration.");
  }

  console.log("Imported and verified the saved Work Louder configuration.");
} finally {
  await rpc.close();
}
