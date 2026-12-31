function workerMain() {
  async function render({ bytes, width, height }) {
    if (width < 1 || height < 1 || width > 4096 || height > 4096 ||
        width * height > 8388608) throw new Error("Surface exceeds Cult limits");
    const module = await WebAssembly.compile(prepareModule(bytes));
    const surface = new OffscreenCanvas(width, height);
    const ctx = surface.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D unavailable");

    let calls = 4096, pixels = 64 * 1024 * 1024, logs = 128, failure;
    // A Wasm exception handler can catch a host throw. Never publish that frame.
    function fail(message) {
      failure = new Error(message);
      throw failure;
    }
    function call() {
      if (failure) throw failure;
      if (--calls < 0) fail("Host call limit exceeded");
    }
    function fill(x, y, w, h, rgba) {
      call();
      if (w < 0 || h < 0) fail("Negative rectangle size");
      // Clip in integer space before handing extreme i32 values to Canvas.
      const left = Math.max(0, x), top = Math.max(0, y);
      const dx = Math.min(width, x + w) - left;
      const dy = Math.min(height, y + h) - top;
      if (dx <= 0 || dy <= 0) return;
      pixels -= dx * dy;
      if (pixels < 0) fail("Pixel budget exceeded");
      ctx.fillStyle = "#" + (rgba >>> 0).toString(16).padStart(8, "0");
      ctx.fillRect(left, top, dx, dy);
    }
    function log(value) {
      call();
      if (--logs < 0) fail("Console limit exceeded");
      console.log(value);
    }
    const instance = await WebAssembly.instantiate(module, {
      cult_graphics_v1: {
        clear(rgba) {
          ctx.globalCompositeOperation = "copy";
          fill(0, 0, width, height, rgba);
          ctx.globalCompositeOperation = "source-over";
        },
        fill_rect: fill,
        get_width() { call(); return width; },
        get_height() { call(); return height; },
      },
      cult_console_v1: {
        whisper_int32: log,
        whisper_int64: log,
        whisper_bool(value) {
          if (value !== 0 && value !== 1) fail("Invalid boolean");
          log(Boolean(value));
        },
      },
    });
    instance.exports.start();
    if (failure) throw failure;
    if (ctx.isContextLost()) throw new Error("Canvas context lost");
    return surface.transferToImageBitmap();
  }

  self.onmessage = async ({ data }) => {
    try {
      const bitmap = await render(data);
      self.postMessage({ bitmap }, [bitmap]);
    } catch (error) {
      self.postMessage({ error: error.message || "Execution failed" });
    }
  };
}
