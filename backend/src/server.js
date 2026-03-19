import "dotenv/config";
import http from "http";
import express from "express";
import cors from "cors";
import morgan from "morgan";
import rateLimit from "express-rate-limit";
import mongoose from "mongoose";
import router from "./routes/index.js";
import { initWebSocket } from "./services/websocket.js";
import { startNewsFetcher } from "./services/newsFetcher.js";

const PORT        = process.env.PORT        || 3000;
const MONGODB_URI = process.env.MONGODB_URI || "mongodb://localhost:27017/cryptofakenews";
const ENABLE_NEWS_FETCHER = process.env.ENABLE_NEWS_FETCHER !== "false";

const app    = express();
const server = http.createServer(app); // raw http.Server for WebSocket

// Middleware
app.use(cors({ origin: process.env.CORS_ORIGIN || "*" }));
app.use(express.json({ limit: "2mb" }));
app.use(morgan("dev"));
app.use("/api/", rateLimit({ windowMs: 15 * 60 * 1000, max: 100, standardHeaders: true, legacyHeaders: false }));

// Routes
app.use("/api", router);
app.get("/health", (_req, res) => res.json({ status: "ok", service: "backend" }));
app.use((_req, res) => res.status(404).json({ success: false, error: "Route not found" }));
app.use((err, _req, res, _next) => res.status(500).json({ success: false, error: err.message }));

async function start() {
  try {
    await mongoose.connect(MONGODB_URI);
    console.log(`✅ MongoDB connected`);

    // Init WebSocket on the same http server
    initWebSocket(server);

    server.listen(PORT, () => {
      console.log(`🚀 Backend on http://localhost:${PORT}`);
      console.log(`🔌 WebSocket on ws://localhost:${PORT}/ws`);
    });

    // Start CryptoPanic live feed (optional)
    if (ENABLE_NEWS_FETCHER) {
      startNewsFetcher();
    }
  } catch (err) {
    console.error("❌ Startup failed:", err.message);
    process.exit(1);
  }
}

start();