import { sourceURL, download } from "./loader.js";

try {
  if (window !== top) throw new Error("Top-level navigation required");
  const bytes = await download(sourceURL(location.hash.slice(1)));
  const frame = document.createElement("iframe");
  frame.title = "Cult surface";
  frame.src = "sandbox.html";
  // The sandbox has an opaque origin. Transfer once to this child only.
  frame.onload = () => {
    frame.onload = null;
    frame.contentWindow.postMessage(bytes, "*", [bytes]);
  };
  document.body.append(frame);
} catch (error) {
  document.body.textContent = `Cult: ${error.message}`;
}
