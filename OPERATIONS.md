# Setup

Use the Bun version in [package.json](package.json) and Node in [.node-version](.node-version). After moving the checkout, rerun security setup before committing.

```sh
bun install --frozen-lockfile
bun run setup:security
bun run dev --host 127.0.0.1
```

## Optional sync

Keep public settings unset for local-only use and Account tests. To enable sync, use [.env.example](.env.example) in local `.env` or Cloudflare's build environment and rebuild. All public values ship to phones.

1. In Clerk, use email codes for sign-up and sign-in. Disable passwords, usernames and phones. Activate the Convex integration for the `convex` audience.
2. Use `bunx convex dev` for development. Set `CLERK_JWT_ISSUER_DOMAIN` on each Convex deployment to the matching Clerk Frontend API URL. Pair its deployment URL with the Clerk publishable key. Before merging a sync or shared-trip change to `main`, run `bunx convex deploy` so production has the latest schema and functions (`trips` and additive `shared*` tables) before the new client ships. Never roll back the Convex backend to a build that lacks the `guest` argument validator once guest clients have shipped, because Convex argument-validation errors echo rejected argument values (including capability tokens).
3. Before enabling a social sign-in flag, configure the connection in Clerk and register its exact redirect URI with the provider. Store client secrets only in Clerk. Limit Facebook permissions to public profile and email.
4. Anonymous invite lookups enforce a single-row global failure ceiling (`anon:global` in `sharedAnonLimits`, 600 failures per 5 minutes). This v1 design accepts single-row write contention and global anonymous availability impact under sustained distributed guessing in exchange for bounded storage; account callers use separate per-user limits and are unaffected.

## Cloudflare

Pushes to `main` deploy through the dashboard. Keep these generated files out of Git. Use this build command, then `bunx wrangler deploy` as the deploy command.

```sh
bun run build && bun -e 'await Bun.write("wrangler.json", JSON.stringify({name:"krab",compatibility_date:"2026-11-02",assets:{directory:"./build",not_found_handling:"single-page-application"}})); await Bun.write("build/_headers", "/service-worker.js\n  Cache-Control: no-cache\n/_app/immutable/*\n  Cache-Control: public, max-age=31536000, immutable\n");'
```

After deployment, run [`bun scripts/check-deploy.ts`](scripts/check-deploy.ts).

## Recover phones from a broken worker

1. Replace [the worker entry](src/service-worker/index.ts) with `import './kill-switch';`. In [vite.config.ts](vite.config.ts), add `serviceWorker: { register: false }` to the `sveltekit` options.
2. Run `bun run ci` and `bun run build`. Confirm that `build/service-worker.js` contains the [kill switch](src/service-worker/kill-switch.ts) and `build/index.html` no longer registers a worker.
3. Deploy at the same worker URL with the same headers. On an affected phone, open Krab online and reload. Check that `await navigator.serviceWorker.getRegistration()` returns `undefined`, `await caches.keys()` contains no `krab-shell-` cache and the stored trip still appears. Never clear site data.
4. To restore offline use, revert both edits and redeploy.
