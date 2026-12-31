// Inspect only the metadata V8 doesn't expose as typed JS reflection. Validate
// first: the engine checks section boundaries, LEBs, indices and all code.
function prepareModule(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes.length > 512 * 1024) throw new Error("Wasm exceeds 512 KiB");
  if (!WebAssembly.validate(bytes)) throw new Error("Invalid WebAssembly");

  const signatures = new Map([
    ["cult_graphics_v1.clear", "i->"],
    ["cult_graphics_v1.fill_rect", "iiiii->"],
    ["cult_graphics_v1.get_width", "->i"],
    ["cult_graphics_v1.get_height", "->i"],
    ["cult_console_v1.whisper_int32", "i->"],
    ["cult_console_v1.whisper_int64", "l->"],
    ["cult_console_v1.whisper_bool", "i->"],
  ]);
  let pos = 8; // magic and version
  const byte = () => bytes[pos++];
  function uint() {
    let n = 0;
    for (let shift = 0; shift <= 28; shift += 7) {
      const b = byte();
      n |= (b & 127) << shift;
      if (!(b & 128)) return n >>> 0;
    }
    throw new Error("Invalid integer");
  }
  const utf8 = new TextDecoder("utf-8", { ignoreBOM: true });
  function name() {
    const length = uint();
    const start = pos;
    pos += length;
    return utf8.decode(bytes.subarray(start, pos));
  }
  function vector(limit, read) {
    const count = uint();
    if (count > limit) throw new Error("Wasm vector exceeds Cult limits");
    for (let i = 0; i < count; i++) read();
  }
  function values() {
    let result = "";
    vector(32, () => {
      const type = byte();
      if (type !== 0x7f && type !== 0x7e) throw new Error("Expected i32 or i64");
      result += type === 0x7f ? "i" : "l";
    });
    return result;
  }

  const types = [], functions = [];
  let imports = 0, start, sealed;
  while (pos < bytes.length) {
    const section = pos;
    const id = byte();
    const length = uint();
    const end = pos + length;
    switch (id) {
      case 0: case 9: case 10: // custom, elements, code
        pos = end;
        break;
      case 1:
        vector(4096, () => {
          if (byte() !== 0x60) throw new Error("Expected function type");
          types.push(`${values()}->${values()}`);
        });
        break;
      case 2:
        vector(32, () => {
          const module = name(), field = name();
          if (byte() !== 0) throw new Error("Only function imports are allowed");
          const signature = types[uint()];
          const expected = signatures.get(`${module}.${field}`);
          if (!expected) throw new Error("Unknown Cult import");
          if (signature !== expected) throw new Error(`Wrong signature for ${field}`);
          functions.push(signature);
          imports++;
        });
        break;
      case 3:
        vector(4096, () => functions.push(types[uint()]));
        break;
      case 4:
        vector(1, () => {
          if (byte() !== 0x70) throw new Error("Expected funcref table");
          const flags = byte(), min = uint();
          if (flags > 1 || min > 1024 || (flags && uint() > 1024)) {
            throw new Error("Unsupported table limits");
          }
          // Cult closure tables have no declared maximum. Encode max = min
          // so table.grow cannot allocate beyond the original function slots.
          if (!flags) {
            const size = min < 128 ? [min] : [(min & 127) | 128, min >> 7];
            const table = [1, 0x70, 1, ...size, ...size];
            sealed = new Uint8Array(section + 2 + table.length + bytes.length - end);
            sealed.set(bytes.subarray(0, section));
            sealed.set([4, table.length, ...table], section);
            sealed.set(bytes.subarray(end), section + 2 + table.length);
          }
        });
        break;
      case 5: throw new Error("Linear memory is unsupported");
      case 7:
        vector(256, () => {
          const field = name(), kind = byte(), index = uint();
          if (field === "start" && kind === 0) start = functions[index];
        });
        break;
      case 8: throw new Error("Automatic Wasm start section is forbidden");
      default: throw new Error(`Unsupported Wasm section ${id}`);
    }
    if (pos !== end) throw new Error("Unsupported Wasm encoding");
  }
  if (start !== "->") throw new Error("Expected exported function start: () -> ()");
  if (!imports) throw new Error("Expected a Cult v1 import");
  return sealed ?? bytes;
}
