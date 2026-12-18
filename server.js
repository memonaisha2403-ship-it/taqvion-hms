require("dotenv").config();
const fs = require("fs");
const path = require("path");
const express = require("express");
const cookieParser = require("cookie-parser");
const multer = require("multer");

const { HttpError } = require("./server/core");
const { seed } = require("./server/seed");
const authRouter = require("./server/routes_auth");
const founderRouter = require("./server/routes_founder");
const adminRouter = require("./server/routes_admin");
const clinicalRouter = require("./server/routes_clinical");
const { router: opsRouter } = require("./server/routes_ops");

const app = express();
app.set("trust proxy", 1);
app.use(cookieParser());
app.use(express.json({ limit: "2mb" }));

const configuredOrigins = (process.env.CORS_ORIGINS || "http://localhost:3000,http://127.0.0.1:3000")
  .split(",")
  .map((o) => o.trim().replace(/\/+$/, ""))
  .filter((o) => o && o !== "*");

function isAllowedOrigin(req, origin) {
  if (!origin) return true;
  const clean = origin.replace(/\/+$/, "");
  if (configuredOrigins.includes(clean)) return true;
  const appUrl = (process.env.APP_URL || "").trim().replace(/\/+$/, "");
  if (appUrl && (clean === appUrl || clean === appUrl.replace("://ais-dev-", "://ais-pre-") || clean === appUrl.replace("://ais-pre-", "://ais-dev-"))) {
    return true;
  }
  const hosts = [req.get("host"), ...(req.get("x-forwarded-host") || "").split(",")]
    .map((h) => (h || "").trim())
    .filter(Boolean);
  for (const host of hosts) {
    if (clean === `https://${host}` || clean === `http://${host}`) return true;
  }
  return false;
}

app.use("/api", (req, res, next) => {
  const origin = req.get("origin");
  if (origin && isAllowedOrigin(req, origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Authorization,Content-Type");
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method) && origin && !isAllowedOrigin(req, origin)) {
    return res.status(403).json({ detail: "Origin not allowed" });
  }
  return next();
});

app.get("/api/", (_req, res) => {
  res.json({ service: "TAQVION HMS", status: "ok" });
});

app.use("/api/auth", authRouter);
app.use("/api/founder", founderRouter);
app.use("/api", adminRouter);
app.use("/api", clinicalRouter);
app.use("/api", opsRouter);

app.use("/api", (_req, res) => {
  res.status(404).json({ detail: "Not found" });
});

app.use((err, _req, res, _next) => {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ detail: err.detail });
  }
  if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
    return res.status(400).json({ detail: "File must be under 5MB" });
  }
  console.error("[TAQVION HMS] Unhandled error:", err);
  return res.status(500).json({ detail: "Internal server error" });
});

const buildDir = path.join(__dirname, "frontend", "build");
app.get("/service-worker.js", (_req, res) => {
  res.setHeader("Content-Type", "application/javascript; charset=utf-8");
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  res.send('self.addEventListener("install",()=>self.skipWaiting());self.addEventListener("activate",(e)=>e.waitUntil(caches.keys().then((ks)=>Promise.all(ks.map((k)=>caches.delete(k)))).then(()=>self.clients.claim())));');
});
app.use(express.static(buildDir, {
  index: false,
  setHeaders(res, filePath) {
    if (filePath.endsWith("index.html")) {
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    }
  },
}));
app.use("/static", (_req, res) => res.status(404).end());
app.get("*", (_req, res) => {
  const indexFile = path.join(buildDir, "index.html");
  if (fs.existsSync(indexFile)) {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    return res.sendFile(indexFile);
  }
  return res.status(503).send("Frontend build not found. Run npm run build first.");
});

seed();

const PORT = parseInt(process.env.PORT, 10) || 3000;
app.listen(PORT, "0.0.0.0", () => {
  console.log(`[TAQVION HMS] Server running on http://0.0.0.0:${PORT}`);
});
