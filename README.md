# Cult Chromium extension

Navigate to `https://host/index.wasm` and the extension calls the module's
`start()` once, then displays one frame. The site supplies **only Wasm**.
Chromium still uses packaged extension HTML, JavaScript and CSS internally.
Rendering uses Chromium's WebAssembly engine and native Canvas 2D, with no
direct C++/Skia access, framework, runtime dependencies or build step.

## Try it

1. Open `chrome://extensions`, enable **Developer mode**, choose **Load
   unpacked**, and select this repo's **`extension/`** directory. Allow site
   access on the hosts you want to use.
2. From the repo root, with the Cult compiler on `PATH` and Python 3:

   ```sh
   demo=$(mktemp -d)
   cult build example/poster.cult -o "$demo/index.wasm"
   python3 example/serve.py "$demo/index.wasm"
   ```

   Without Cult, replace the `cult build` line with `node test/modules.mjs "$demo"`
   (Node 24.2+). This generates a smaller rectangle demo and test cases.
   The server only serves the selected file.
3. Visit **http://127.0.0.1:8000/index.wasm**. The compiled example draws a
   mint C with gold and rose accents. The server also redirects `/` here with
   an HTTP 302. Stop it with Ctrl+C.

Any HTTP(S) server can return a direct `200` with `Content-Type: application/wasm`.
`/sub/dir/index.wasm?version=2` works too. The name is case-sensitive. Other
files, ordinary pages and Wasm subresource requests are left alone. There is
no site discovery. A root redirect is optional; redirects **from the Wasm
fetch** are rejected.

## Execution and permissions

- `declarativeNetRequestWithHostAccess` installs one persistent dynamic rule
  for matching top-level GET navigations. HTTP and HTTPS host permissions
  allow automatic redirection and fetching across sites without requiring
  CORS or a toolbar click. Restricting site access limits where it works.
  The service worker installs the rule on install/update and never receives
  a stream of browsing URLs.
- Only `viewer.html` is web-accessible. Its fragment carries the source URL,
  including the query, which can appear in history. Avoid secrets in URLs.
  The viewer checks the URL and path, omits credentials and referrers, and
  limits the download to 512 KiB and 10 seconds. Its fetch is not a navigation.
- The viewer transfers bytes once to an opaque-origin Manifest V3 sandbox.
  There is no privileged callback. Its worker is built from packaged
  functions only. CSP blocks network connections there and permits Wasm
  compilation only in the sandbox. The worker validates, instantiates,
  calls `start`, and transfers the completed OffscreenCanvas bitmap back
  to the sandbox. A trap, rejected call or timeout displays an error.

## Cult v1 subset

The engine must validate the binary. It must export a function `start: () -> ()`,
have **no automatic Wasm start section**, and import at least one of these
functions. Only these exact signatures are accepted:

| Module | Function | Parameters | Result |
| --- | --- | --- | --- |
| `cult_graphics_v1` | `clear` | `i32 rgba` | none |
| `cult_graphics_v1` | `fill_rect` | `i32 x, y, width, height, rgba` | none |
| `cult_graphics_v1` | `get_width`, `get_height` | none | `i32` |
| `cult_console_v1` | `whisper_int32`, `whisper_bool` | `i32` (bool: 0 or 1) | none |
| `cult_console_v1` | `whisper_int64` | `i64` | none |

Colors are signed i32 bit patterns `0xRRGGBBAA`. Clear replaces the entire
surface including alpha. Rectangles use source-over, signed top-left coordinates,
nonnegative sizes and clipping. Dimensions are backing pixels, one per CSS
pixel at load. Reload to resize. Console output stays in the worker console.
There is no animation, input, filesystem or network ABI.

Limits per run: 2 seconds in the worker, 4,096 host calls, 128 logs,
4,096 pixels per axis, 8,388,608 surface pixels and 67,108,864 pixels of cumulative
clipped drawing. The loader supports integer function signatures and one
`funcref` table up to 1,024 entries; closure tables without a maximum are
capped at their initial size. Linear memory, globals, non-function imports
and unsupported sections are rejected.

**Trust boundary:** ABI compatibility does not verify authorship.
Any site can produce these bytes or initiate a matching top-level navigation.
The rule cannot require a user gesture. This is an unpacked POC. Remote Wasm
and sandboxed execution need Chrome Web Store policy review; approval is
not assumed.

## Tests

Use Node 24.2+ for the unit tests and fixtures. Browser tests additionally
need Python 3.10+ and Playwright with a full Chromium build supporting
`--load-extension` (Headless Shell lacks extensions).

```sh
node --test test/extension.test.mjs
python3 -m pip install playwright==1.62.0
python3 -m playwright install chromium --no-shell
python3 test/browser.py
python3 test/browser.py --cult cult --screenshot /tmp/cult-poster.png
```

Pass `--chromium /path/to/chromium` to use an existing full build. The browser
test uses a disposable profile, loopback HTTP fixtures and the installed
navigation rule. `--cult` compiles the original example into a temporary
directory and uses its bytes for the main pixel checks.
