import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { Result } from 'effect';

const TYPES: Record<string, string> = {
  '.css': 'text/css',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2'
};

const typeOf = (file: string) =>
  TYPES[extname(file)] ?? 'application/octet-stream';

const decoded = (pathname: string) =>
  Result.try({
    try: () => decodeURIComponent(pathname),
    catch: () => 'malformed' as const
  });

const read = (root: string, path: string) => {
  const file = join(root, normalize(path));
  const fallback = join(root, 'index.html');
  return readFile(file).then(
    (body) => ({ body, type: typeOf(file) }),
    () => readFile(fallback).then((body) => ({ body, type: typeOf(fallback) }))
  );
};

const listen = (
  root: string,
  port: number,
  redirects: Record<string, string>,
  served: string[],
  stall?: string
) =>
  new Promise<Server>((resolve) => {
    const server = createServer((request, response) => {
      const { pathname } = new URL(request.url ?? '/', 'http://site');
      served.push(pathname);
      if (pathname === stall) {
        response.writeHead(200, { 'content-type': typeOf(pathname) });
        response.write('partial');
        return;
      }
      const location = redirects[pathname];
      if (location) {
        response.writeHead(302, { location, 'cache-control': 'no-cache' });
        response.end();
        return;
      }
      const path = decoded(pathname);
      if (Result.isFailure(path)) {
        response.writeHead(400, { 'cache-control': 'no-cache' });
        response.end();
        return;
      }
      void read(root, path.success).then(({ body, type }) => {
        response.writeHead(200, {
          'content-type': type,
          'cache-control': 'no-cache'
        });
        response.end(body);
      });
    });
    server.listen(port, '127.0.0.1', () => {
      resolve(server);
    });
  });

const stop = (server: Server | null) =>
  new Promise<void>((resolve) => {
    if (!server) {
      resolve();
      return;
    }
    server.closeAllConnections();
    server.close(() => {
      resolve();
    });
  });

export type Site = {
  origin: string;
  deploy: (
    build: string,
    redirects?: Record<string, string>,
    stall?: string
  ) => Promise<void>;
  takeDown: () => Promise<void>;
  served: () => string[];
};

export const siteAt = (port: number): Site => {
  let server: Server | null = null;
  const served: string[] = [];
  const takeDown = async () => {
    await stop(server);
    server = null;
  };
  return {
    origin: `http://127.0.0.1:${String(port)}/`,
    takeDown,
    served: () => served.splice(0),
    deploy: async (build, redirects = {}, stall) => {
      await takeDown();
      server = await listen(build, port, redirects, served, stall);
    }
  };
};
