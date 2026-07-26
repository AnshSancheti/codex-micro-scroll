import assert from "node:assert/strict";
import test from "node:test";
import { radialToAxes, shouldResetStaleInput } from "../joystick.mjs";

const closeTo = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9);

test("normalized radial angles map to Cartesian axes", () => {
  const right = radialToAxes(0, 1);
  closeTo(right.x, 1);
  closeTo(right.y, 0);

  const down = radialToAxes(0.25, 0.5);
  closeTo(down.x, 0);
  closeTo(down.y, 0.5);
});

test("degree angles are supported and distance is clamped", () => {
  const left = radialToAxes(180, 2);
  closeTo(left.x, -1);
  closeTo(left.y, 0);
});

test("invalid radial input resolves to neutral", () => {
  assert.deepEqual(radialToAxes(Number.NaN, 1), { x: 0, y: 0 });
  assert.deepEqual(radialToAxes(0, Number.POSITIVE_INFINITY), { x: 0, y: 0 });
});

test("watchdog resets only active stale input", () => {
  assert.equal(
    shouldResetStaleInput({
      active: true,
      lastInputTime: 100,
      now: 451,
      timeoutMs: 350,
    }),
    true,
  );
  assert.equal(
    shouldResetStaleInput({
      active: true,
      lastInputTime: 100,
      now: 450,
      timeoutMs: 350,
    }),
    false,
  );
  assert.equal(
    shouldResetStaleInput({
      active: false,
      lastInputTime: 0,
      now: 1_000,
      timeoutMs: 350,
    }),
    false,
  );
});
