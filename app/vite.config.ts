import { existsSync, readFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const here = dirname(fileURLToPath(import.meta.url));

// Server-only secrets for `vite dev`: GEMINI_* from app/.env.local, else ../feasibility/.env (both git-ignored).
// They go into process.env for the api/ functions; nothing here reaches client code (no VITE_ prefix, no define).
function loadServerEnv() {
  const file = [resolve(here, ".env.local"), resolve(here, "../feasibility/.env")].find(existsSync);
  if (!file) return;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = /^\s*(GEMINI_[A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}

// Serve app/api/<name>.ts at /api/<name> during development, the way Vercel runs them when deployed
function devApi(): Plugin {
  return {
    name: "dev-api",
    configureServer(server) {
      loadServerEnv();
      server.middlewares.use(async (req, res, next) => {
        const name = /^\/api\/([a-z-]+)(?:\?|$)/.exec(req.url ?? "")?.[1];
        if (!name || !existsSync(resolve(here, `api/${name}.ts`))) return next();
        try {
          const mod = await server.ssrLoadModule(`/api/${name}.ts`);
          const handler = mod[req.method ?? "GET"];
          if (typeof handler !== "function") {
            res.statusCode = 405;
            return res.end();
          }
          const response: Response = await handler(await toRequest(req));
          res.statusCode = response.status;
          response.headers.forEach((v, k) => res.setHeader(k, v));
          res.end(Buffer.from(await response.arrayBuffer()));
        } catch (e) {
          server.ssrFixStacktrace(e as Error);
          next(e);
        }
      });
    },
  };
}

async function toRequest(req: IncomingMessage): Promise<Request> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
  if (!headers.has("x-forwarded-for")) headers.set("x-forwarded-for", req.socket.remoteAddress ?? "local");
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  return new Request(`http://localhost${req.url}`, { method: req.method, headers, body: hasBody ? Buffer.concat(chunks) : undefined });
}

export default defineConfig({ plugins: [react(), devApi()] });
