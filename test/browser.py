"""Exercise the unpacked extension via real HTTP navigations in a fresh profile."""
import argparse
import subprocess
import tempfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urlsplit

from playwright.sync_api import Error, expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
WIDTH, HEIGHT = 800, 480


class Fixture(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        self.server.requests.append((self.path, self.headers))
        path = urlsplit(self.path).path
        modules = self.server.modules
        mime = "application/wasm"
        if path in ("/", "/redirect/index.wasm"):
            self.send_response(302)
            self.send_header("Location", "/index.wasm" if path == "/" else "/unexpected")
            self.end_headers()
            return
        if path == "/ordinary":
            mime = "text/html"
            body = b"<!doctype html><title>ordinary</title><a href='/index.wasm'>Cult</a>"
        elif path in ("/index.wasm", "/deep/site/index.wasm", "/other.wasm", "/Index.wasm"):
            body = modules["index"]
        elif path == "/mime/index.wasm":
            body, mime = modules["index"], "text/plain"
        elif path == "/bad/index.wasm":
            body = b"invalid"
        elif path == "/large/index.wasm":
            body = bytes(512 * 1024 + 1)
        elif path.endswith("/index.wasm") and path.split("/")[1] in modules:
            body = modules[path.split("/")[1]]
        else:
            self.send_response(404)
            self.end_headers()
            return
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            if path != "/large/index.wasm":  # Client can abort on Content-Length alone.
                raise


def pixels(canvas, *points):
    return canvas.evaluate("""(canvas, points) => {
        const ctx = new OffscreenCanvas(canvas.width, canvas.height).getContext("2d");
        ctx.drawImage(canvas, 0, 0);
        return points.map(([x,y]) => [...ctx.getImageData(x, y, 1, 1).data]);
    }""", points)


def exercise(browser, server, screenshot):
    base = f"http://127.0.0.1:{server.server_port}"
    browser.add_cookies([{"url": base, "name": "test", "value": "private"}])
    sw = next(iter(browser.service_workers), None) or browser.wait_for_event("serviceworker")
    assert sw.url.endswith("/install.js")
    rules = sw.evaluate("""async () => {
        for (let i = 0; i < 100; i++) {
            const rules = await chrome.declarativeNetRequest.getDynamicRules();
            if (rules.length) return rules;
            await new Promise(resolve => setTimeout(resolve, 20));
        }
    }""")
    assert len(rules) == 1
    viewer = sw.url.removesuffix("install.js") + "viewer.html#"
    page = browser.pages[0]
    page.set_default_timeout(5000)
    frame = page.frame_locator("iframe")
    canvas = frame.locator("canvas")
    requests = server.requests

    def visit(path, target=None):
        page.goto(base + path)
        assert page.url == viewer + base + (target or path), page.url

    visit("/index.wasm")
    expect(canvas).to_be_visible()
    assert canvas.evaluate("c => [c.width, c.height]") == [WIDTH, HEIGHT]
    assert pixels(canvas, (0, 0), (100, 50), (300, 110), (300, 260), (WIDTH-50, HEIGHT-52)) == [
        [20, 33, 52, 255], [62, 229, 171, 255], [255, 180, 92, 255],
        [240, 84, 116, 255], [240, 84, 116, 255],
    ]
    assert len(requests) == 1 and requests[0][0] == "/index.wasm"
    assert canvas.evaluate("() => [origin, typeof self.chrome?.runtime]") == ["null", "undefined"]
    assert canvas.evaluate("""async (canvas, url) => {
        try { await fetch(url, {mode: "no-cors"}); return false; }
        catch { return true; }
    }""", base + "/unexpected")
    if screenshot:
        page.screenshot(path=screenshot)
    print("PASS direct navigation, one GET, sandbox, dimensions and five pixel probes")

    visit("/", "/index.wasm")
    expect(canvas).to_be_visible()
    assert [path for path, _ in requests[-2:]] == ["/", "/index.wasm"]
    query = "/deep/site/index.wasm?a=1&b=%23+two%2Fthree&b=3"
    visit(query + "#ignored", query)
    expect(canvas).to_be_visible()
    assert requests[-1][0] == query
    for path, headers in requests:
        if path != "/":
            assert not any(k in headers for k in ("Cookie", "Referer", "Authorization"))
    print("PASS HTTP 302, nested path, query, omitted credentials and referrer")

    requests.clear()
    page.goto(base + "/ordinary?q=/index.wasm")
    assert page.title() == "ordinary"
    assert not any(p.startswith("/index.wasm") for p, _ in requests)
    assert page.evaluate("""async () => {
        const r = await fetch('/index.wasm');
        return [r.headers.get('content-type'), (await r.arrayBuffer()).byteLength];
    }""") == ["application/wasm", len(server.modules["index"])]
    assert "Cookie" in requests[-1][1]
    for path in ["/other.wasm", "/Index.wasm"]:
        with page.expect_download() as event:
            try:
                page.goto(base + path)
            except Error as exc:
                assert "Download is starting" in str(exc)
        assert event.value.url == base + path
    page.locator("a").click()
    expect(canvas).to_be_visible()
    assert page.url == viewer + base + "/index.wasm"
    assert "Referer" not in requests[-1][1] and "Cookie" not in requests[-1][1]
    print("PASS ordinary HTML, subresource fetch, other downloads and explicit link navigation")

    visit("/alpha/index.wasm")
    expect(canvas).to_be_visible()
    assert pixels(canvas, (0, 0), (3, 1), (4, 1), (0, 2)) == [
        [0, 255, 0, 255], [0, 255, 0, 255], [255, 0, 0, 128], [255, 0, 0, 128],
    ]
    print("PASS clear replaces alpha, signed clipping and exclusive rectangle edges")

    logs = []
    page.on("console", lambda msg: logs.append(msg.text))
    visit("/once/index.wasm")
    expect(canvas).to_be_visible()
    assert logs.count("3210") == 1
    page.set_viewport_size({"width": 4096, "height": 2049})
    visit("/index.wasm")
    expect(frame.locator("body")).to_contain_text("Surface exceeds")
    expect(canvas).to_have_count(0)
    page.set_viewport_size({"width": WIDTH, "height": HEIGHT})
    print("PASS one start call and backing surface limit")

    for case, reason in {
        "mime": "application/wasm", "redirect": "Download failed",
        "large": "512 KiB", "missing-file": "404",
    }.items():
        visit(f"/{case}/index.wasm")
        expect(page.locator("body")).to_contain_text(reason)
        expect(page.locator("iframe")).to_have_count(0)
    assert not any(path == "/unexpected" for path, _ in requests)
    print("PASS MIME, redirect, oversized download and HTTP error rejection")

    for case, reason in {
        "bad": "Invalid WebAssembly", "missing": "exported function start",
        "signature": "exported function start", "import": "Wrong signature",
        "automatic": "Automatic Wasm start", "trap": "unreachable",
        "budget": "Host call limit", "negative": "Negative rectangle",
        "bool": "Invalid boolean", "overdraw": "Pixel budget",
    }.items():
        visit(f"/{case}/index.wasm")
        expect(frame.locator("body")).to_contain_text(reason)
        expect(canvas).to_have_count(0)
    print("PASS ten invalid modules or guest failures, no partial frames")

    with page.expect_worker() as event:
        visit("/infinite/index.wasm")
    worker = event.value
    assert worker.url.startswith("blob:null/")
    with worker.expect_event("close", timeout=5000):
        assert page.evaluate("document.title") == "Cult"
        expect(frame.locator("body")).to_contain_text("Execution timed out")
    expect(canvas).to_have_count(0)
    assert worker not in page.workers
    visit("/index.wasm")
    expect(canvas).to_be_visible()
    print("PASS infinite loop terminated; viewer responsive and next navigation renders")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--chromium", help="Path to a full Chromium or Chrome for Testing executable")
    parser.add_argument("--cult", help="Compile example/poster.cult for the main fixture")
    parser.add_argument("--screenshot")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp, ThreadingHTTPServer(("127.0.0.1", 0), Fixture) as server:
        subprocess.run(["node", ROOT / "test/modules.mjs", tmp], check=True)
        if args.cult:
            subprocess.run([args.cult, "build", ROOT / "example/poster.cult",
                            "-o", Path(tmp) / "index.wasm"], check=True)
        server.modules = {f.stem: f.read_bytes() for f in Path(tmp).glob("*.wasm")}
        server.requests = []
        print("Cult compiler" if args.cult else "Test fixture", len(server.modules["index"]), "bytes")
        Thread(target=server.serve_forever, daemon=True).start()
        with sync_playwright() as pw:
            ext = ROOT / "extension"
            browser = pw.chromium.launch_persistent_context(
                Path(tmp) / "profile", executable_path=args.chromium, channel="chromium",
                headless=True, viewport={"width": WIDTH, "height": HEIGHT},
                ignore_default_args=["--disable-extensions"],
                args=[f"--disable-extensions-except={ext}", f"--load-extension={ext}",
                      "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
                      "--proxy-server=127.0.0.1:1", "--proxy-bypass-list=127.0.0.1"],
            )
            try:
                print(browser.browser.version)
                exercise(browser, server, args.screenshot)
            finally:
                browser.close()
                server.shutdown()
