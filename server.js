import http from "http";
import https from "https";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

const projectRoot = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(projectRoot, "src", "main", "resources");
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

const port = Number(process.env.PORT) || 4173;
const securePort = Number(process.env.HTTPS_PORT) || 4174;

function handle(req, res) {
  const url = decodeURIComponent((req.url || "/").split("?")[0]);
  const relative = url === "/" ? "index.html" : url.replace(/^\/+/, "");
  const file = path.normalize(path.join(root, relative));
  if (!file.startsWith(root)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  fs.readFile(file, (error, data) => {
    if (error) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    res.writeHead(200, {
      "Content-Type": types[path.extname(file)] || "application/octet-stream",
      "Cache-Control": "no-cache",
    });
    res.end(data);
  });
}

const server = http.createServer(handle);
const secureServer = https.createServer({
  pfx: fs.readFileSync(path.join(projectRoot, "certs", "township.pfx")),
  passphrase: "township-local",
}, handle);

function phoneAddresses() {
  const addresses = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === "IPv4" && !entry.internal && entry.address.startsWith("192.168.1.")) {
        addresses.push(entry.address);
      }
    }
  }
  return addresses;
}

server.listen(port, "0.0.0.0", () => {
  console.log(`Phone, same Wi-Fi: http://192.168.1.3:${port}`);
  for (const address of phoneAddresses()) {
    console.log(`Open this on the phone: http://${address}:${port}`);
  }
});

secureServer.listen(securePort, "0.0.0.0", () => {
  console.log(`Offline copy address: https://192.168.1.3:${securePort}`);
});
