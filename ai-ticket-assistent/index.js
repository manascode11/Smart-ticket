import "dotenv/config";
import express from "express";
import mongoose from "mongoose";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { serve } from "inngest/express";

import { inngest } from "./Inngest/client.js";
import { onUserSignup } from "./Inngest/functions/on-signup.js";
import { onTicketCreated } from "./Inngest/functions/on-ticket.js";
import authRoutes from "./routes/user.js";
import ticketRoutes from "./routes/ticket.js";

const REQUIRED_ENV = ["MONGO_URI", "JWT_SECRET", "STAFF_SIGNUP_TOKEN", "GEMINI_API_KEY"];
const missing = REQUIRED_ENV.filter((key) => !process.env[key]);

if (missing.length) {
  console.error(`Missing required environment variables: ${missing.join(", ")}`);
  process.exit(1);
}

if (process.env.JWT_SECRET.length < 32) {
  console.error("JWT_SECRET must be at least 32 characters long");
  process.exit(1);
}

const PORT = process.env.PORT || 3000;
const isProduction = process.env.NODE_ENV === "production";

const app = express();

app.disable("x-powered-by");
if (isProduction) app.set("trust proxy", 1);

app.use(helmet());
app.use(cors({ exposedHeaders: ["X-Total-Count", "X-Page", "X-Limit", "X-Total-Pages"] }));

app.use((req, res, next) => {
  const started = Date.now();
  res.on("finish", () => {
    console.log(`${req.method} ${req.originalUrl} ${res.statusCode} ${Date.now() - started}ms`);
  });
  next();
});

app.use(
  "/api/inngest",
  express.json({ limit: "4mb" }),
  serve({ client: inngest, functions: [onUserSignup, onTicketCreated] })
);

app.use(express.json({ limit: "100kb" }));

app.get("/", (req, res) => {
  res.send("Smart Ticket Assistant API is running smoothly!");
});

app.get("/health", (req, res) => {
  const dbReady = mongoose.connection.readyState === 1;
  res.status(dbReady ? 200 : 503).json({
    status: dbReady ? "ok" : "unavailable",
    uptime: process.uptime(),
  });
});

app.use(
  "/api",
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 300,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many requests. Please try again later.", message: "Too many requests. Please try again later." },
  })
);

app.use("/api/auth", authRoutes);
app.use("/api/tickets", ticketRoutes);

app.use((req, res) => {
  const message = `Route not found: ${req.method} ${req.originalUrl}`;
  res.status(404).json({ error: message, message });
});

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);

  let status = err.status || err.statusCode || 500;
  let message = err.message || "Internal Server Error";

  if (err.type === "entity.parse.failed") {
    status = 400;
    message = "Malformed JSON body";
  } else if (err.type === "entity.too.large") {
    status = 413;
    message = "Payload too large";
  } else if (err.code === 11000) {
    status = 409;
    message = "Resource already exists";
  } else if (err.name === "CastError") {
    status = 400;
    message = "Invalid identifier";
  }

  if (status >= 500) {
    console.error("Unhandled error:", err);
    if (isProduction) message = "Internal Server Error";
  }

  res.status(status).json({ error: message, message });
});

let server;

const shutdown = (signal) => {
  console.log(`${signal} received, shutting down`);
  const forceExit = setTimeout(() => process.exit(1), 10000);
  forceExit.unref();

  if (!server) return process.exit(0);

  server.close(async () => {
    await mongoose.connection.close();
    process.exit(0);
  });
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("unhandledRejection", (reason) => {
  console.error("Unhandled rejection:", reason);
});

const start = async () => {
  try {
    mongoose.set("strictQuery", true);
    await mongoose.connect(process.env.MONGO_URI, {
      maxPoolSize: 20,
      serverSelectionTimeoutMS: 10000,
    });
    console.log("MongoDB connected successfully");

    server = app.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
    });
  } catch (error) {
    console.error("MongoDB connection error:", error.message);
    process.exit(1);
  }
};

start();