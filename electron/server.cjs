const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
  ".map": "application/json; charset=utf-8",
};

const DEFAULT_PORT = 47311;
const PORT_ATTEMPTS = 10;

function readPreferredPort(portFile) {
  try {
    const saved = JSON.parse(fs.readFileSync(portFile, "utf8"));
    if (Number.isInteger(saved.port) && saved.port > 1024 && saved.port < 65535) return saved.port;
  } catch {
    // First run, or the file was removed.
  }
  return DEFAULT_PORT;
}

function rememberPort(portFile, port) {
  try {
    fs.mkdirSync(path.dirname(portFile), { recursive: true });
    fs.writeFileSync(portFile, JSON.stringify({ port }), "utf8");
  } catch {
    // Not fatal: the next launch falls back to the default port.
  }
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      server.removeListener("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.removeListener("error", onError);
      resolve(server.address().port);
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, "127.0.0.1");
  });
}

/**
 * Serve a directory over http://127.0.0.1:<port>/.
 *
 * The port must be identical between launches: browser storage is keyed by
 * origin, and the origin includes the port. A random port would give every
 * launch its own empty database, which looks exactly like "nothing was saved".
 */
async function startLocalServer(root, { portFile, preferredPort } = {}) {
  const server = http.createServer((req, res) => {
    const requested = decodeURIComponent((req.url || "/").split("?")[0]);
    const relative = requested === "/" ? "index.html" : requested.replace(/^\/+/, "");
    const target = path.join(root, relative);
    const safe = path.resolve(target).startsWith(path.resolve(root));
    const file =
      safe && fs.existsSync(target) && fs.statSync(target).isFile() ? target : path.join(root, "index.html");
    fs.readFile(file, (error, buffer) => {
      if (error) {
        res.writeHead(500, { "content-type": "text/plain" });
        res.end("Could not load the app files.");
        return;
      }
      res.writeHead(200, {
        "content-type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream",
        "cache-control": "no-store",
      });
      res.end(buffer);
    });
  });

  const preferred = preferredPort ?? (portFile ? readPreferredPort(portFile) : DEFAULT_PORT);
  const candidates = [];
  for (let offset = 0; offset < PORT_ATTEMPTS; offset += 1) candidates.push(preferred + offset);

  let port = null;
  for (const candidate of candidates) {
    try {
      port = await listen(server, candidate);
      break;
    } catch (error) {
      if (error.code !== "EADDRINUSE") throw error;
    }
  }
  if (port === null) {
    // Every fixed port was busy. A random one keeps the app usable, but the
    // planner data will not follow the user to the next launch.
    port = await listen(server, 0);
  }
  if (portFile) rememberPort(portFile, port);
  return { server, port, url: `http://127.0.0.1:${port}/` };
}

module.exports = { startLocalServer, readPreferredPort, DEFAULT_PORT };
