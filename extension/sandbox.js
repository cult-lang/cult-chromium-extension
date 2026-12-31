// An opaque-origin page cannot start a chrome-extension:// worker directly.
// Only these packaged functions contribute source; Wasm arrives as binary data.
const code = new Blob([prepareModule.toString(), "\n(", workerMain.toString(), ")()"],
                      { type: "text/javascript" });

window.addEventListener("message", function receive(event) {
  if (parent === window || event.source !== parent || !(event.data instanceof ArrayBuffer)) return;
  window.removeEventListener("message", receive);
  const url = URL.createObjectURL(code);
  let worker, timer, finished = false;
  function finish(error, bitmap) {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    worker?.terminate();
    URL.revokeObjectURL(url);
    if (error) {
      document.body.textContent = `Cult: ${error}`;
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("bitmaprenderer").transferFromImageBitmap(bitmap);
    document.body.append(canvas);
  }
  try {
    worker = new Worker(url);
    timer = setTimeout(() => finish("Execution timed out"), 2000);
    worker.onerror = () => finish("Worker failed");
    worker.onmessage = ({ data }) => finish(data.error, data.bitmap);
    worker.postMessage({ bytes: event.data, width: innerWidth, height: innerHeight }, [event.data]);
  } catch (error) {
    finish(error.message);
  }
});
