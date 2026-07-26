import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WorkLouderRPC } from "./worklouder-rpc.mjs";

const projectDirectory = path.dirname(fileURLToPath(import.meta.url));
const toIndex = process.argv.indexOf("--to");
const toPath = toIndex >= 0 ? process.argv[toIndex + 1] : "private-config";
if (!toPath) throw new Error("--to requires a configuration directory.");
const configDirectory = path.resolve(projectDirectory, toPath);

const rpc = new WorkLouderRPC();
await rpc.open();

try {
  const keymapContents = await rpc.readFile("keymap.json");
  const smartActionsContents = await rpc.readFile("smart_actions.json");

  await mkdir(configDirectory, { recursive: true });
  await writeFile(
    path.join(configDirectory, "keymap.json"),
    `${JSON.stringify(JSON.parse(keymapContents.toString("utf8")), null, 2)}\n`,
  );
  await writeFile(
    path.join(configDirectory, "smart_actions.json"),
    `${JSON.stringify(JSON.parse(smartActionsContents.toString("utf8")), null, 2)}\n`,
  );
  console.log(`Exported live device configuration to ${configDirectory}`);
} finally {
  await rpc.close();
}
