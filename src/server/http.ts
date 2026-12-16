import { resolve } from "node:path";
import type { Actor } from "../contract/desk.ts";
import { Login, read, requireThat } from "../contract/operation.ts";
import { revision } from "../knowledge/service.ts";
import { actorFor } from "./fixtures.ts";
import { exampleHost } from "./example.ts";
import type { Host } from "./host.ts";
import {dispatch,readDesk} from "./dispatch.ts";
import {emptyCommand,failure,headers,json,parseBody} from "./transport.ts";

interface Session {
  actor: Actor;
  host: Host;
}
export function serve(
  base: Host,
  options: { port?: number; assets?: string; fresh?: () => Host } = {},
) {
  const sessions = new Map<string, Session>();
  // Only revision cursors travel over SSE. Every new snapshot is authorized from the cookie.
  const watchers = new Set<() => void>();
  const signal = () => {
    for (const refresh of watchers) refresh();
  };
  function updates(req: Request, id: string, session: Session) {
    let dispose = () => {};
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const encoder = new TextEncoder();
        let current = "";
        let ticks = 0;
        let done = false;
        const send = (s: string) => controller.enqueue(encoder.encode(s));
        const writeHead = () => {
          if (done) return;
          if (sessions.get(id) !== session) {
            send("event: reset\ndata: session\n\n");
            dispose();
            controller.close();
            return;
          }
          const head = revision(session.host, session.actor);
          if (current !== head) {
            current = head;
            send("id: " + head + "\ndata: " + head + "\n\n");
          } else if (++ticks % 12 === 0) send(": keep-alive\n\n");
        };
        // A disconnected subscriber must never change the result of an already committed action.
        const refresh = () => {
          try {
            writeHead();
          } catch {
            dispose();
            controller.error(new Error("Unable to refresh the live stream."));
          }
        };
        // Also observe writes from the separate stdio process sharing the same SQLite file.
        const timer = setInterval(refresh, 1000);
        dispose = () => {
          done = true;
          clearInterval(timer);
          watchers.delete(refresh);
          req.signal.removeEventListener("abort", dispose);
        };
        req.signal.addEventListener("abort", dispose, { once: true });
        watchers.add(refresh);
        refresh();
      },
      cancel() {
        dispose();
      },
    });
    return new Response(body, {
      headers: { ...headers, "Content-Type": "text/event-stream", "X-Accel-Buffering": "no" },
    });
  }
  const created = new Set<Host>();
  const assets = resolve(options.assets ?? "dist");
  const server = Bun.serve({
    hostname: "127.0.0.1",
    reusePort: false,
    port: options.port ?? 0,
    maxRequestBodySize: 128 * 1024,
    development: false,
    async fetch(req, server) {
      try {
        const url = new URL(req.url),
          path = url.pathname;
        const host = req.headers.get("host");
        requireThat(
          host === "127.0.0.1:" + server.port || host === "localhost:" + server.port,
          "LocalOnly",
          "This demo only accepts loopback requests.",
          403,
        );
        const origin = req.headers.get("origin");
        requireThat(
          !origin || origin === "http://" + host,
          "CrossOrigin",
          "Use the local demo origin.",
          403,
        );
        requireThat(
          req.method === "GET" || req.method === "POST",
          "Method",
          "Unsupported method.",
          405,
        );
        if (!path.startsWith("/api/")) {
          if (
            req.method === "GET" &&
            (path === "/" || /^\/[a-z0-9.-]+\.(js|css|woff2|svg|html)$/iu.test(path))
          ) {
            const file = Bun.file(assets + (path === "/" ? "/index.html" : path));
            if (await file.exists()) return new Response(file, { headers });
          }
          return new Response("Not found", { status: 404, headers });
        }
        const cookie = req.headers.get("cookie")?.match(/(?:^|;\s*)desk=([a-f0-9-]+)/u)?.[1];
        const previous = cookie ? sessions.get(cookie) : undefined;
        function open(session: Session) {
          if (cookie) sessions.delete(cookie);
          const token = crypto.randomUUID();
          sessions.set(token, session);
          signal();
          return json(
            session.host.desk(session.actor),
            200,
            "desk=" + token + "; HttpOnly; SameSite=Strict; Path=/",
          );
        }
        // Role switching is an explicit sandbox control. Business requests never choose a principal.
        if (req.method === "GET" && path === "/api/desk" && !previous)
          return open({ actor: actorFor("morrow", "steward"), host: base });
        requireThat(previous, "SessionRequired", "Open the purchasing desk to begin.", 401);
        const { actor, host: app } = previous;
        if (req.method === "GET") {
          if (path === "/api/knowledge/stream" && cookie) {
            server.timeout(req, 0);
            return updates(req, cookie, previous);
          }
          return json(readDesk(app,actor,path));
        } else {
          const input = await parseBody(req);
          switch (path) {
            case "/api/demo/example": {
              emptyCommand(input);
              requireThat(options.fresh,"Unavailable","This host has a fixed data file.");
              const example=await exampleHost();
              created.add(example);
              return open({actor:actorFor("morrow","steward"),host:example});
            }
            case "/api/demo/session": {
              const { tenant, role } = read(Login, input);
              return open({ actor: actorFor(tenant, role), host: app });
            }
            case "/api/demo/new": {
              emptyCommand(input);
              requireThat(options.fresh, "Unavailable", "This host has a fixed data file.");
              const fresh = options.fresh();
              created.add(fresh);
              return open({ actor: actorFor("morrow", "steward"), host: fresh });
            }
          }
          return json(await dispatch(app,actor,path,input,req.headers.get("x-order-grant")??"",signal));
        }
      } catch (error) {
        return failure(error);
      }
    },
  });
  return {
    url: server.url.origin,
    async close() {
      sessions.clear();
      signal();
      await server.stop(true);
      for (const app of created) app.close();
    },
  };
}
