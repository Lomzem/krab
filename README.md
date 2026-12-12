# Krab

A client-rendered SvelteKit app for keeping track of crab pots and nets on the water. It drops gear at the phone's location, records bait and depth for each drop and can record catch for collected drops, and lists gear in the water with distance, direction and time in the water. The Map tab shows drops on an OpenFreeMap street map. Ending a trip keeps it under Past trips, where its days and drops can be reviewed on the map or the trip deleted. After one online load, Krab launches and restores the active trip with no signal.

Trip data lives on the phone in IndexedDB. An optional account (email code, Google or Facebook through Clerk) backs up the active trip and past trips to Convex, so a phone whose site data is cleared or evicted gets them back after signing in. Without an account, Krab sends nothing to Clerk or Convex. Map provider requests carry no position. Read [GLOSSARY.md](GLOSSARY.md) before product work.

## Setup

Install [Bun](https://bun.sh/docs/installation) **1.4.4** and Node.js **26.13.0** (recorded in `.node-version`; the minimum is 22.18.0, which runs TypeScript files directly). No environment file, cloud account, API key or service credential is needed: without the two cloud sync values, the Account sheet says Cloud sync unavailable and everything else works. To turn on cloud sync, follow [Cloud sync](#cloud-sync).

```sh
bun install --frozen-lockfile
bun run setup:security
bun run dev --host 127.0.0.1
```

Installation runs `prepare`, which synchronizes SvelteKit types and activates Lefthook. `setup:security` downloads the [official Gitleaks 8.30.1 release](https://github.com/gitleaks/gitleaks/releases/tag/v8.30.1), verifies its pinned SHA-256, installs it in the ignored `.tools/gitleaks` and reinstalls the hook. Complete both steps before committing, and run setup again after moving the checkout.

## Checks

| Command                          | Behavior                                                                                                     |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `bun run format`                 | Format source, configuration and Markdown; sort Tailwind classes                                             |
| `bun run format:check`           | Check formatting without rewriting files                                                                     |
| `bun run lint`                   | Run ESLint with strict type-aware rules and the `krab/*` policy rules                                        |
| `bun run check`                  | Synchronize SvelteKit and type-check the project and the service worker; any compiler warning fails          |
| `bun run test:unit`              | Run the Vitest suites under `src/**/*.test.ts` and `scripts/verify-krab/**/*.test.ts`                        |
| `bun run test:policy`            | Run paired valid and invalid probes through `lint`, `check` and `format:check` in a disposable copy          |
| `bun run test:security`          | Prove the commit hook and the staged and history secret scans in disposable repositories                     |
| `bun run ci`                     | Run `format:check`, `lint`, `check` and `test:unit` in order, beside `test:policy`, in under a minute        |
| `bun run build`                  | Write the static site, with its `index.html` fallback, to `build/`                                           |
| `bun run check:assets`           | Check the emitted manifest, icons and installation metadata in `build/`                                      |
| `bun run build:next`             | Keep the current `build/` as `.svelte-kit/previous-build`, then build a newer version for the update test    |
| `bun run test:e2e`               | Run the Playwright WebKit suite (iPhone emulation, axe WCAG 2.2 AA in both themes) against existing builds   |
| `bun run test:recipes`           | Run the verify-krab journey recipes against the built app with the e2e provider fixtures                     |
| `bun run test:e2e:container`     | Build twice, then run `test:e2e` in the `mcr.microsoft.com/playwright:v<version>-noble` image (needs Docker) |
| `bun run test:recipes:container` | Build once, then run `test:recipes` in the same image                                                        |

WebKit does not launch natively on every Linux host, so run the browser suites locally through the container commands. Test output goes to the ignored `test-results/`.

Every commit runs `secrets:staged`, `format:check`, `lint`, `check` and `test:unit` through Lefthook. Both secret scans pass `--redact=100` and print only path, line and rule. `bun run secrets:history` scans all fetched refs and rejects shallow clones.

## CI

[GitHub Actions](.github/workflows/ci.yml) runs on pushes to `main`, pull requests and manual dispatch, with read-only repository permission and no deployment. Every job sets `timeout-minutes` of at most 5 and starts at once:

- `checks` scans full history, then runs `format:check`, `lint`, `check`, `test:unit`, `build` and `check:assets`.
- `policy` runs `test:policy`.
- `security` runs `test:security`.
- `browser` builds inside the pinned Playwright container and runs `test:e2e` in 6 shards and `test:recipes` in 4 shards. Only the `test:e2e` shards run `build:next`, because only `e2e/offline-and-update.test.ts` reads the previous build.

CodeRabbit automatic reviews are off in `.coderabbit.yaml`. Request a manual review only when asked.

## Offline shell

The service worker in `src/service-worker/index.ts` keeps one `krab-shell-<version>` cache of the app shell, immutable build files and static assets. It serves only same-origin `GET` requests; map tiles and other third-party requests go to the network. It never touches IndexedDB. A new build installs in the background, has no `skipWaiting`, and takes over on the next launch after every Krab page has closed. While a trip is active and Krab is visible, Krab requests a screen wake lock, which the browser may not support or may refuse. Use the [device checklist](.agents/skills/verify-krab/features/device-checks.md) for Home Screen installation, offline launch, updates and wake lock on a real iPhone.

## Cloud sync

Cloud sync is optional. Copy `.env.example` to `.env` and fill in the public settings, or set them in the Cloudflare build environment.

| Variable                       | Value                                                       |
| ------------------------------ | ----------------------------------------------------------- |
| `PUBLIC_CLERK_PUBLISHABLE_KEY` | Clerk publishable key (`pk_test_…` or `pk_live_…`)          |
| `PUBLIC_CONVEX_URL`            | Convex deployment URL (`https://<deployment>.convex.cloud`) |
| `PUBLIC_GOOGLE_SIGN_IN`        | Optional. Set to `true` to offer Google alongside email.    |
| `PUBLIC_FACEBOOK_SIGN_IN`      | Optional. Set to `true` to offer Facebook alongside email.  |

The settings ship in the bundle. If the Clerk key or Convex URL is empty, the build still succeeds and cloud sync stays off.

Set up the free tiers once:

1. **Clerk.** Create an application. Under **User & authentication**, turn on **Email address** with **Email verification code** for sign-in and sign-up, and turn off passwords, usernames and phone numbers. Under **Integrations**, activate **Convex**. This sets the audience (`aud`) of the Clerk session token to `convex`. Krab uses that token directly. Copy the publishable key and the Frontend API URL (the JWT issuer domain).
2. **Convex.** Run `bunx convex dev` once, sign in, create a project, and let it push `convex/` and generate the ignored `convex/_generated/`. In the Convex dashboard, set the deployment environment variable `CLERK_JWT_ISSUER_DOMAIN` to the Clerk Frontend API URL. Run `bunx convex deploy` for production and use that deployment URL.
3. **Optional Google sign-in.** Enable Google for sign-up and sign-in in Clerk's **SSO connections**. In production, register a Google web client with the exact authorized redirect URI shown by Clerk. Store the client ID and secret in Clerk. Set `PUBLIC_GOOGLE_SIGN_IN=true` only after configuring the connection. Krab receives Clerk's return at `/?google=callback` in the same tab.
4. **Optional Facebook sign-in.** Enable Facebook for sign-up and sign-in in Clerk's **SSO connections**. In Meta, configure Facebook Login with the exact valid OAuth redirect URI shown by Clerk. Request only the public profile and email permissions. Store the app ID and app secret in Clerk. Once the connection is live, set `PUBLIC_FACEBOOK_SIGN_IN=true`. Krab receives Clerk's return at `/?facebook=callback` in the same tab. If Facebook omits the email address, Krab asks for email verification before backup.
5. Put the public settings in `.env` (local) and the Cloudflare build environment, then rebuild.

How Krab keeps within the free tiers:

- A phone that never opened Account sends nothing to Clerk or Convex and never loads `@clerk/clerk-js`. Clerk loads when someone sends a code, starts or returns from Google or Facebook sign-in, or reopens Krab while signed in. Clerk session polling and focus touches are off.
- Sync uses `ConvexHttpClient` over HTTPS only, with no WebSocket or live query.
- Every local trip write and delete records the trip in an outbox in the same IndexedDB transaction. Writes push 5 s after the last one, as one `trips:pushBatch` call; Trip End pushes at once; sign-in pulls, then backs up every trip the server lacks; coming back online or to the foreground pulls and pushes at most once a minute; Account has Sync now. GPS fixes and typing never sync.
- One sync runs at a time. Failures back off exponentially with jitter, and a `429` waits for its `Retry-After`. A push whose answer was lost retries with the same batch id, and the server replays its stored receipt.
- Each trip carries a server revision. A push that expected an older revision gets the server copy back instead of overwriting it; Krab merges the two (drops and gear unioned by id, a collected drop and a recorded catch kept, clashing gear numbers renumbered) and pushes the result. A deleted trip leaves a tombstone that wins over a stale edit.
- Signing out keeps every trip on the phone and forgets only the sync cursor and server revisions.

## Deploy

Cloudflare hosting is configured in the Cloudflare dashboard, which runs these commands on pushes to `main`. The repository tracks neither `wrangler.json` nor `build/_headers`.

Build command:

```sh
bun run build && bun -e 'await Bun.write("wrangler.json", JSON.stringify({name:"krab",compatibility_date:"2026-11-02",assets:{directory:"./build",not_found_handling:"single-page-application"}})); await Bun.write("build/_headers", "/service-worker.js\n  Cache-Control: no-cache\n/_app/immutable/*\n  Cache-Control: public, max-age=31536000, immutable\n");'
```

Deploy command:

```sh
bunx wrangler deploy
```

After a deploy, check the app shell, the worker headers and body, and one immutable asset:

```sh
curl -sI https://krab.lomzem.dev/
curl -sI https://krab.lomzem.dev/service-worker.js
curl -s https://krab.lomzem.dev/service-worker.js | head -c 200
asset="$(curl -s https://krab.lomzem.dev/ | grep -o '/_app/immutable/[^"]*\.js' | head -n 1)"
curl -sI "https://krab.lomzem.dev${asset:?no immutable script in the app shell}"
```

`/` must answer `200` directly with an HTML `Content-Type`, because the worker rejects a redirected app shell. The worker must have a JavaScript `Content-Type` and `Cache-Control: no-cache`, and its body must be the worker, not the HTML fallback. The immutable asset must have `Cache-Control: public, max-age=31536000, immutable`.

### Service worker kill switch

If a broken worker reaches phones, ship `src/service-worker/kill-switch.ts`. It activates at once, deletes every `krab-shell-` cache and unregisters itself. IndexedDB is never touched.

1. Replace the contents of `src/service-worker/index.ts` with `import './kill-switch';`.
2. In `vite.config.ts`, pass `serviceWorker: { register: false }` to `sveltekit({ ... })`.
3. Run the checks and `bun run build`. Confirm that `build/service-worker.js` contains the kill-switch code and that `build/index.html` does not register a worker.
4. Merge to `main` so the dashboard deploys it. Keep the worker at `/service-worker.js` with the same headers.

On an affected phone, open Krab online once, then reload. `navigator.serviceWorker.getRegistration()` must resolve to `undefined`, `caches.keys()` must have no `krab-shell-` entry, and the stored trip must still show. To restore offline support, revert both changes and deploy normally.

## Code organization

Feature code lives in `src/lib/features/<feature>/`, and code outside the feature, including routes, scripts and tests, reaches it only through its `index.ts`. Code that several features use lives in `src/lib/shared/`, which imports no feature. `src/routes/` stays thin. `#lib/*` resolves to `src/lib/*` through `package.json` imports. Tailwind theme tokens for light and dark live in `src/app.css`, and `krab/chrome-tokens` holds chrome to them. UI SDK (`@ui-sdk/svelte`) is the only headless UI library, and `krab/ui-sdk-priority` keeps `bits-ui` and `shadcn-svelte` out; see `AGENTS.md`. Third-party attributions live in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
