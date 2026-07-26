import { randomInt } from "node:crypto";
import { EventEmitter } from "node:events";
import { HIDAsync, devices } from "node-hid";

const vendorId = 12346;
const productId = 33432;
const vendorUsagePage = 0xff00;
const rpcChannel = 2;
const reportId = 6;
const reportSize = 64;
const payloadSize = 61;

function isBluetoothDevice(device) {
  return (device.release & 3) !== 0;
}

export function selectDevice(candidates, transport = "any") {
  if (!["any", "wired", "bluetooth"].includes(transport)) {
    throw new Error(`Unknown transport "${transport}".`);
  }

  const matching = candidates.filter(
    (device) =>
      device.vendorId === vendorId &&
      device.productId === productId &&
      device.usagePage === vendorUsagePage &&
      device.path,
  );
  const eligible = matching.filter((device) => {
    if (transport === "wired") return !isBluetoothDevice(device);
    if (transport === "bluetooth") return isBluetoothDevice(device);
    return true;
  });
  eligible.sort((left, right) => {
    const transportDifference =
      Number(isBluetoothDevice(left)) - Number(isBluetoothDevice(right));
    return transportDifference || String(left.path).localeCompare(String(right.path));
  });

  if (eligible.length === 0) {
    const qualifier = transport === "any" ? "" : ` ${transport}`;
    throw new Error(`Creator Micro 2${qualifier} vendor interface was not found.`);
  }

  const preferredTransport = isBluetoothDevice(eligible[0]) ? "bluetooth" : "wired";
  const preferred = eligible.filter(
    (device) =>
      (isBluetoothDevice(device) ? "bluetooth" : "wired") === preferredTransport,
  );
  if (preferred.length > 1) {
    throw new Error(
      `Multiple Creator Micro 2 ${preferredTransport} interfaces were found; ` +
        "disconnect the device you do not want to use.",
    );
  }
  return preferred[0];
}

export class WorkLouderRPC extends EventEmitter {
  constructor({ transport = "any" } = {}) {
    super();
    this.hid = undefined;
    this.transport = transport;
    this.isBluetooth = false;
    this.buffer = "";
    this.pending = new Map();
    this.notificationHandlers = new Map();
  }

  async open() {
    const target = selectDevice(devices(), this.transport);

    this.isBluetooth = isBluetoothDevice(target);
    this.hid = await HIDAsync.open(target.path, { nonExclusive: true });
    this.hid.on("data", (data) => this.handleData(data));
    this.hid.on("error", (error) => {
      this.rejectAll(error);
      this.emit("disconnect", error);
    });
  }

  async close() {
    this.rejectAll(new Error("RPC connection closed."));
    await this.hid?.close();
    this.hid = undefined;
  }

  handleData(data) {
    if (data[0] !== reportId || data[1] !== rpcChannel) return;
    const length = data[2];
    this.buffer += Buffer.from(data.subarray(3, 3 + length)).toString("utf8");

    const lines = this.buffer.split(/\r?\n/);
    this.buffer = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      let message;
      try {
        message = JSON.parse(trimmed);
      } catch {
        continue;
      }

      const id = message.id ?? message.i;
      const method = message.method ?? message.m;
      if (id === undefined && method) {
        const handlers = this.notificationHandlers.get(method);
        const params = message.params ?? message.p;
        for (const handler of handlers ?? []) handler(params);
        continue;
      }

      const pending = this.pending.get(String(id));
      if (!pending) continue;

      clearTimeout(pending.timer);
      this.pending.delete(String(id));
      if (message.error) {
        pending.reject(new Error(message.error.message ?? "Unknown device RPC error."));
      } else {
        pending.resolve(message.result);
      }
    }
  }

  onNotification(method, handler) {
    let handlers = this.notificationHandlers.get(method);
    if (!handlers) {
      handlers = new Set();
      this.notificationHandlers.set(method, handlers);
    }
    handlers.add(handler);
    return () => handlers.delete(handler);
  }

  rejectAll(error) {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }

  async call(method, params = null) {
    if (!this.hid) throw new Error("RPC connection is not open.");

    let id;
    do {
      id = String(randomInt(0, 999));
    } while (this.pending.has(id));

    const payload = Buffer.from(JSON.stringify({ method, params, id: Number(id) }));
    const response = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timed out calling ${method}.`));
      }, 10_000);
      this.pending.set(id, { resolve, reject, timer });
    });

    try {
      for (let offset = 0; offset < payload.length; offset += payloadSize) {
        const chunk = payload.subarray(offset, offset + payloadSize);
        const report = Buffer.alloc(reportSize);
        report[0] = reportId;
        report[1] = rpcChannel;
        report[2] = chunk.length;
        chunk.copy(report, 3);
        await this.hid.write(report);
        if (this.isBluetooth) {
          await new Promise((resolve) => setTimeout(resolve, 8));
        }
      }
    } catch (error) {
      const pending = this.pending.get(id);
      if (pending) {
        clearTimeout(pending.timer);
        this.pending.delete(id);
        pending.reject(error);
      }
    }

    return response;
  }

  async readFile(fileName) {
    const chunks = [];
    let offset = 0;
    let totalSize = 0;

    do {
      const result = await this.call("fs.readbin", {
        file: fileName,
        offset,
        len: 3072,
      });
      totalSize = result.total_size;
      const chunk = Buffer.from(result.data, "base64");
      if (chunk.length === 0 && offset < totalSize) {
        throw new Error(`Received an empty chunk while reading ${fileName}.`);
      }
      chunks.push(chunk);
      offset += chunk.length;
    } while (offset < totalSize);

    return Buffer.concat(chunks);
  }

  async writeFile(fileName, contents) {
    const data = Buffer.from(contents);
    for (let offset = 0; offset < data.length; offset += 3072) {
      const chunk = data.subarray(offset, offset + 3072);
      await this.call("fs.writebin", {
        file: fileName,
        data: chunk.toString("base64"),
        append: true,
        completed: offset + chunk.length >= data.length,
        offset,
      });
      if (this.isBluetooth) {
        await new Promise((resolve) => setTimeout(resolve, 30));
      }
    }
  }
}
