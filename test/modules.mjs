// Small, deterministic binary fixtures. No compiler or committed .wasm needed.
import { writeFileSync } from "node:fs";
import { join } from "node:path";

function leb(n, signed = false) {
  const low = n & 127;
  const rest = n >> 7;
  if (rest === (signed && (low & 64) ? -1 : 0)) return [low];
  return [low | 128, ...leb(rest, signed)];
}
const sized = bytes => [...leb(bytes.length), ...bytes];
const name = str => sized([...Buffer.from(str)]);
const section = (id, bytes) => [id, ...sized(bytes)];
const types = str => sized([...str].map(c => c === "i" ? 0x7f : 0x7e));
const signature = (params = "", results = "") => [0x60, ...types(params), ...types(results)];
const graphics = "cult_graphics_v1";
const drawing = [
  [graphics, "clear", "i"],
  [graphics, "fill_rect", "iiiii"],
  [graphics, "get_width", "", "i"],
  [graphics, "get_height", "", "i"],
];

export function fixture({
  imports = drawing, params, results, code = [], entry = "start",
  automatic = false, extra = [], descriptor,
} = {}) {
  const index = descriptor ? 0 : imports.length;
  return Uint8Array.from([
    0, 97, 115, 109, 1, 0, 0, 0,
    ...section(1, [imports.length + 1, ...imports.flatMap(([, , p, r]) => signature(p, r)),
                   ...signature(params, results)]),
    ...section(2, [imports.length, ...imports.flatMap(([mod, field], i) =>
      [...name(mod), ...name(field), ...(descriptor ?? [0, i])])]),
    ...section(3, [1, imports.length]),
    ...extra,
    ...section(7, [1, ...name(entry), 0, index]),
    ...(automatic ? section(8, [index]) : []),
    ...section(10, [1, ...sized([0, ...code, 0x0b])]),
  ]);
}

const i32 = n => [0x41, ...leb(n | 0, true)];
const call = i => [0x10, i];
const clear = color => [...i32(color), ...call(0)];
const rect = (...args) => [...args.flatMap(i32), ...call(1)];
const fromEdge = (i, n) => [...call(i), ...i32(n), 0x6b];
const loop = body => [0x03, 0x40, ...body, 0x0c, 0, 0x0b];

if (import.meta.main) {
  const modules = {
    index: fixture({ code: [
      ...clear(0x142134ff),
      ...rect(96, 48, 192, 48, 0x3ee5abff),
      ...rect(288, 96, 48, 48, 0xffb45cff),
      ...rect(288, 240, 48, 48, 0xf05474ff),
      ...fromEdge(2, 144), ...fromEdge(3, 64), ...i32(96), ...i32(16), ...i32(0xf05474ff), ...call(1),
    ] }),
    alpha: fixture({ code: [...clear(-1), ...clear(0xff000080), ...rect(-4, -1, 8, 3, 0x00ff00ff)] }),
    missing: fixture({ entry: "other" }),
    signature: fixture({ params: "i" }),
    import: fixture({ imports: [[graphics, "clear", "l"]] }),
    automatic: fixture({ automatic: true, code: [0] }),
    trap: fixture({ code: [...clear(-1), 0] }),
    infinite: fixture({ code: loop([]) }),
    budget: fixture({ code: loop([...call(2), 0x1a]) }),
    overdraw: fixture({ code: loop(clear(0x123456ff)) }),
    negative: fixture({ code: rect(0, 0, -1, 1, -1) }),
    bool: fixture({ imports: [["cult_console_v1", "whisper_bool", "i"]], code: [...i32(2), ...call(0)] }),
    once: fixture({ imports: [["cult_console_v1", "whisper_int32", "i"]], code: [...i32(3210), ...call(0)] }),
  };
  for (const [key, bytes] of Object.entries(modules)) {
    writeFileSync(join(process.argv[2], key + ".wasm"), bytes);
  }
}
