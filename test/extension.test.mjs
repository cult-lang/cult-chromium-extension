import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { download, MAX_BYTES, sourceURL } from "../extension/loader.js";
import { fixture } from "./modules.mjs";

const abi = readFileSync(new URL("../extension/abi.js", import.meta.url), "utf8");
const prepare = runInNewContext(`${abi}\nprepareModule`, { TextDecoder });
function rejects(options, reason) {
  const bytes = fixture(options);
  assert.ok(WebAssembly.validate(bytes), "fixture must pass engine validation");
  assert.throws(() => prepare(bytes), reason);
}

test("only canonical, credential-free HTTP(S) sources ending in /index.wasm", () => {
  for (const raw of ["http://[::1]:2000/index.wasm", "https://host/x%20y/index.wasm?a=%23&b=2"]) {
    assert.equal(sourceURL(raw).href, raw);
  }
  for (const raw of ["", "file:///index.wasm", "data:,/index.wasm", "chrome://x/index.wasm",
    "https://u:p@host/index.wasm", "https://@host/index.wasm", "http:/host/index.wasm",
    "https://host/x/../index.wasm", "https://host/a%2fb/index.wasm", "https://host/index.wasm#",
    "https://host/index.wasm/", "https://host/INDEX.wasm", "https://host/?q=/index.wasm",
    "https://host/notindex.wasm", "https://host\\index.wasm"]) {
    assert.throws(() => sourceURL(raw), undefined, raw);
  }
});

test("download rejects oversized declared and streamed bodies and times out", async t => {
  const url = sourceURL("https://host/index.wasm");
  const response = (chunks, headers) => ({
    status: 200, url: url.href,
    headers: new Headers({ "Content-Type": "application/wasm", ...headers }),
    body: new ReadableStream({ start(c) { chunks.forEach(chunk => c.enqueue(chunk)); c.close(); } }),
  });
  const fetch = t.mock.method(globalThis, "fetch", async () => response([], { "Content-Length": MAX_BYTES + 1 }));
  await assert.rejects(download(url), /512 KiB/);
  fetch.mock.mockImplementation(async () => response([new Uint8Array(MAX_BYTES), Uint8Array.of(1)]));
  await assert.rejects(download(url), /512 KiB/);
  fetch.mock.mockImplementation((_, { signal }) => new Promise((_, reject) => {
    signal.onabort = () => reject(signal.reason);
  }));
  t.mock.method(globalThis, "setTimeout", callback => queueMicrotask(callback));
  await assert.rejects(download(url), /timed out/);
});

test("valid graphics, console and multi-value types", () => {
  const consoleImports = ["int32", "int64", "bool"].map(kind => [
    "cult_console_v1", `whisper_${kind}`, kind === "int64" ? "l" : "i",
  ]);
  for (const bytes of [fixture(), fixture({ imports: consoleImports })]) {
    assert.ok(WebAssembly.validate(prepare(bytes)));
  }
  rejects({ results: "ii", code: [0x41, 1, 0x41, 2] }, /start/);
});

test("reject wrong parameter types, arity or results on every import", () => {
  const graphics = "cult_graphics_v1", console = "cult_console_v1";
  for (const bad of [
    [graphics, "clear", ""], [graphics, "clear", "i", "i"],
    [graphics, "fill_rect", "iiiii", "i"], [graphics, "fill_rect", "iiiil"],
    [graphics, "get_width", "", "l"], [graphics, "get_height", "i", "i"],
    [console, "whisper_int32", "l"], [console, "whisper_int64", "i"],
    [console, "whisper_bool", "i", "i"],
  ]) rejects({ imports: [bad] }, /Wrong signature/);
});

test("reject foreign, ambiguous and non-function imports", () => {
  rejects({ imports: [] }, /Cult v1 import/);
  for (const name of ["other", "constructor", "__proto__"]) {
    rejects({ imports: [["cult_graphics_v1", name]] }, /Unknown/);
  }
  rejects({ imports: [["\ufeffcult_graphics_v1", "clear", "i"]] }, /Unknown/);
  for (const descriptor of [[1, 0x70, 0, 1], [2, 0, 1], [3, 0x7f, 0]]) {
    rejects({ imports: [["cult_graphics_v1", "clear"]], descriptor }, /function imports/);
  }
});

test("bound tables, seal closure slots, reject memory and automatic execution", () => {
  rejects({ extra: [5, 3, 1, 0, 1] }, /memory/);
  rejects({ extra: [4, 5, 1, 0x70, 0, 129, 8] }, /table limits/);
  const closure = prepare(fixture({ extra: [4, 5, 1, 0x70, 0, 128, 1] }));
  assert.ok(WebAssembly.validate(closure));
  assert.ok(Buffer.from(closure).includes(Buffer.from([4, 7, 1, 0x70, 1, 128, 1, 128, 1])));
  rejects({ automatic: true }, /Automatic/);
});

test("reject malformed code, absent start and wrong start signatures", () => {
  assert.throws(() => prepare(fixture({ code: [0xff] })), /Invalid WebAssembly/);
  rejects({ entry: "main" }, /start/);
  rejects({ params: "i" }, /start/);
  rejects({ results: "i", code: [0x41, 1] }, /start/);
});
