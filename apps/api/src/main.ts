import "reflect-metadata";
import "./start-clock.js";
import type { NextFunction, Request, Response } from "express";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { AppModule } from "./app.module.js";
import { corsOptions } from "./cors.js";
import { env } from "./env.js";
import { exitWithin } from "./shutdown.js";

// forceCloseConnections: on shutdown the open streams (/stream/ops, a guest's conversation) are cut
// instead of being waited for; they never end by themselves.
const app = await NestFactory.create<NestExpressApplication>(AppModule, { forceCloseConnections: true });
// Chat requests can carry a photo or two as data URLs (the guest app resizes them first).
app.useBodyParser("json", { limit: "15mb" });
const FILE_CONTENT = /^\/files\/[^/]+\/content$/;
const FILE_FRAME_ANCESTORS = `frame-ancestors ${["http://localhost:*", ...env.corsOrigins].join(" ")}`;
app.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  if (FILE_CONTENT.test(req.path)) {
    res.setHeader("Content-Security-Policy", FILE_FRAME_ANCESTORS);
    return next();
  }
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
  next();
});
app.enableCors(corsOptions(env.corsOrigins));
// Behind one proxy (Cloud Run's front end): req.ip is the caller's address, not the proxy's.
app.set("trust proxy", 1);

// SIGTERM / SIGINT: the hooks run (sweepers and timers stop, connections close, the
// database pool closes), then the process exits with 0. Whatever hangs, it is gone within 5 s.
app.enableShutdownHooks([], { useProcessExit: true });
exitWithin(5_000);
await app.listen(env.port);
console.log(`api on http://localhost:${env.port}`);
