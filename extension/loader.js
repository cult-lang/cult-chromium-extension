export const MAX_BYTES = 512 * 1024;

export function sourceURL(raw) {
  // The fragment is untrusted even if the expected route here is a DNR redirect.
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Missing or invalid source URL");
  }
  if (!["http:", "https:"].includes(url.protocol) ||
      url.href !== raw || url.username || url.password || raw.includes("#") ||
      !url.pathname.endsWith("/index.wasm") || /%(2f|5c|00)/i.test(url.pathname)) {
    throw new Error("Expected a credential-free HTTP(S) /index.wasm URL");
  }
  return url;
}

export async function download(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "error",
      cache: "no-store",
    });
    if (response.status !== 200 || response.url !== url.href) {
      throw new Error(`Expected a direct HTTP 200 response (got ${response.status})`);
    }
    const mime = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (mime !== "application/wasm") throw new Error("Expected Content-Type: application/wasm");
    const tooLarge = "Wasm exceeds 512 KiB";
    if (Number(response.headers.get("content-length")) > MAX_BYTES) throw new Error(tooLarge);

    // Content-Length can be absent, or refer to compressed bytes.
    const reader = response.body.getReader();
    const bytes = new Uint8Array(MAX_BYTES);
    let size = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) return bytes.slice(0, size).buffer;
      if (size + value.length > MAX_BYTES) throw new Error(tooLarge);
      bytes.set(value, size);
      size += value.length;
    }
  } catch (error) {
    if (controller.signal.aborted) throw new Error("Download timed out");
    if (error instanceof TypeError) throw new Error("Download failed (network error or redirect)");
    throw error;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
