import assert from "node:assert/strict";
import test from "node:test";
import { selectDevice } from "../worklouder-rpc.mjs";

const matchingDevice = (path, release) => ({
  vendorId: 12346,
  productId: 33432,
  usagePage: 0xff00,
  path,
  release,
});

test("wired transport is preferred when both transports exist", () => {
  const selected = selectDevice(
    [matchingDevice("bluetooth", 1), matchingDevice("wired", 0)],
    "any",
  );
  assert.equal(selected.path, "wired");
});

test("an explicit transport is honored", () => {
  const selected = selectDevice(
    [matchingDevice("wired", 0), matchingDevice("bluetooth", 1)],
    "bluetooth",
  );
  assert.equal(selected.path, "bluetooth");
});

test("multiple devices on the preferred transport are rejected", () => {
  assert.throws(
    () =>
      selectDevice(
        [matchingDevice("wired-a", 0), matchingDevice("wired-b", 0)],
        "wired",
      ),
    /Multiple Creator Micro 2 wired interfaces/,
  );
});
