import {
  expect,
  test as base,
  type BrowserContext,
  type Page,
  type Route
} from '@playwright/test';

import type { Drop } from '../src/lib/features/trip/index';
import { stationaryFixes } from './held-geolocation';

export { expect };

const OPEN_FREE_MAP = 'https://tiles.openfreemap.org/**';

const CLEAR_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  'base64'
);

const STREET_TILES = 'https://tiles.openfreemap.org/krab-e2e/{z}/{x}/{y}.png';

const STREET_STYLE = {
  version: 8,
  sources: {
    street: { type: 'raster', tiles: [STREET_TILES], tileSize: 256 }
  },
  layers: [{ id: 'street', type: 'raster', source: 'street' }]
};

const CORS = { 'access-control-allow-origin': '*' };

export type Providers = {
  serve: (streetStyle?: unknown) => void;
  cutOff: () => void;
  refuseCors: () => void;
  hold: () => void;
  held: () => number;
};

const fulfil = (
  route: Route,
  streetStyle: unknown,
  headers: Record<string, string> = CORS
) =>
  new URL(route.request().url()).pathname.endsWith('.png')
    ? route.fulfill({
        contentType: 'image/png',
        headers,
        body: CLEAR_PNG
      })
    : route.fulfill({ json: streetStyle, headers });

export const serveProviders = async (
  context: BrowserContext,
  use: (providers: Providers) => Promise<void>
) => {
  let mode: 'serve' | 'cutOff' | 'refuseCors' | 'hold' = 'serve';
  let served: unknown = STREET_STYLE;
  const waiting: Route[] = [];
  const answer = async (route: Route) => {
    if (mode === 'hold') {
      waiting.push(route);
      return;
    }
    if (mode === 'serve') await fulfil(route, served);
    else if (mode === 'refuseCors')
      await fulfil(route, served, {
        'access-control-allow-origin': 'https://elsewhere.example'
      });
    else await route.abort('internetdisconnected');
  };
  await context.route(OPEN_FREE_MAP, answer);
  await use({
    serve: (streetStyle = STREET_STYLE) => {
      mode = 'serve';
      served = streetStyle;
      for (const route of waiting.splice(0)) {
        fulfil(route, served).catch(() => undefined);
      }
    },
    cutOff: () => {
      mode = 'cutOff';
      for (const route of waiting.splice(0)) {
        route.abort('internetdisconnected').catch(() => undefined);
      }
    },
    refuseCors: () => {
      mode = 'refuseCors';
    },
    hold: () => {
      mode = 'hold';
    },
    held: () => waiting.length
  });
};

export const test = base.extend<{ providers: Providers }>({
  serviceWorkers: 'block',
  providers: [
    async ({ context }, use) => {
      await stationaryFixes(context);
      await serveProviders(context, use);
    },
    { auto: true }
  ]
});

export const withoutTabUpdates = (page: Page) =>
  page.addInitScript(() => {
    Reflect.deleteProperty(window, 'BroadcastChannel');
  });

export const workerReady = (page: Page) =>
  page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));

export const controlled = (page: Page) =>
  page.evaluate(() => Boolean(navigator.serviceWorker.controller));

export const toastOf = (page: Page) =>
  page.getByRole('region', { name: 'Messages' }).getByRole('listitem');

export const positionReady = async (page: Page) => {
  const centre = page.getByRole('button', { name: 'Centre on my position' });
  await expect(centre).toBeVisible();
  await expect(centre).not.toHaveAttribute('aria-disabled', 'true');
};

const NATURAL = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base'
});

export const inNaturalOrder = (names: readonly string[]) =>
  names.toSorted((a, b) => {
    const compared = NATURAL.compare(a, b);
    if (compared !== 0) return compared;
    if (a < b) return -1;
    return a > b ? 1 : 0;
  });

type HeldStorage = { releaseStorage?: boolean };

export const holdStorage = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((held) => {
        const request = indexedDB.open('krab');
        request.onsuccess = () => {
          const trips = request.result
            .transaction('trips', 'readwrite')
            .objectStore('trips');
          const keepBusy = () => {
            if ((window as HeldStorage).releaseStorage) return;
            trips.count().onsuccess = keepBusy;
          };
          (window as HeldStorage).releaseStorage = false;
          keepBusy();
          held();
        };
      })
  );

export const releaseStorage = (page: Page) =>
  page.evaluate(() => {
    (window as HeldStorage).releaseStorage = true;
  });

type SpeciesCatch = { kept: number; released: number };
type StoredCatch = { dungeness: SpeciesCatch; rock: SpeciesCatch } | null;

export const crabs = (
  dungenessKept: number,
  dungenessReleased: number,
  rockKept = 0,
  rockReleased = 0
): StoredCatch => ({
  dungeness: { kept: dungenessKept, released: dungenessReleased },
  rock: { kept: rockKept, released: rockReleased }
});

type StoredTrip = {
  startedAt: number;
  gear: { id: string; kind: string; number: number }[];
  drops: {
    id: string;
    gearId: string;
    placedAt: number;
    position: { lat: number } | null;
    collectedAt: number | null;
    catch: StoredCatch;
    bait: string;
  }[];
};

const storedTrips = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<StoredTrip[]>((read, failed) => {
        const request = indexedDB.open('krab');
        request.onsuccess = () => {
          const db = request.result;
          const fail = (reason: string) => {
            db.close();
            failed(new Error(reason));
          };
          if (!db.objectStoreNames.contains('trips')) {
            fail('krab has no trips store');
            return;
          }
          const tx = db.transaction('trips', 'readonly');
          const all = tx.objectStore('trips').getAll();
          all.onsuccess = () => {
            db.close();
            read(all.result as StoredTrip[]);
          };
          all.onerror = () => {
            fail(`could not read trips: ${String(all.error?.name)}`);
          };
          tx.onabort = () => {
            fail(`trips read aborted: ${String(tx.error?.name)}`);
          };
        };
        request.onerror = () => {
          failed(new Error('could not open krab'));
        };
      })
  );

export const storedDrops = async (page: Page) =>
  (await storedTrips(page)).reduce((sum, trip) => sum + trip.drops.length, 0);

export const storedCollections = async (page: Page) =>
  (await storedTrips(page)).flatMap((trip) =>
    trip.drops.map((drop) => ({
      collected: drop.collectedAt !== null,
      catch: drop.catch
    }))
  );

const placementsOf = (trip: StoredTrip) => {
  const kinds = new Map(trip.gear.map((gear) => [gear.id, gear.kind]));
  return trip.drops.map((drop) => ({
    kind: kinds.get(drop.gearId),
    placedAt: drop.placedAt,
    lat: drop.position?.lat ?? null
  }));
};

export const storedPlacements = async (page: Page) =>
  (await storedTrips(page)).flatMap(placementsOf);

export const storedBaits = async (page: Page) =>
  (await storedTrips(page))
    .toSorted((a, b) => a.startedAt - b.startedAt)
    .flatMap((trip) => trip.drops.map((drop) => drop.bait));

type TapCounter = { krabTaps?: { count: number; stop: () => void } };

export const tapsDuring = async (page: Page, steps: () => Promise<void>) => {
  await page.evaluate(() => {
    const counter = { count: 0, stop: () => undefined };
    const press = (event: PointerEvent) => {
      if (event.isTrusted && event.isPrimary && event.button === 0)
        counter.count += 1;
    };
    const typing = (target: EventTarget | null) =>
      target instanceof HTMLElement &&
      (target.isContentEditable ||
        target.matches(
          'textarea, input:not([type=checkbox], [type=radio], [type=button], [type=submit], [type=reset])'
        ));
    const activate = (event: KeyboardEvent) => {
      if (
        event.isTrusted &&
        !event.repeat &&
        (event.key === 'Enter' || (event.key === ' ' && !typing(event.target)))
      )
        counter.count += 1;
    };
    addEventListener('pointerdown', press, { capture: true });
    addEventListener('keydown', activate, { capture: true });
    counter.stop = () => {
      removeEventListener('pointerdown', press, { capture: true });
      removeEventListener('keydown', activate, { capture: true });
    };
    (window as TapCounter).krabTaps = counter;
  });
  await steps();
  const taps = await page.evaluate(() => {
    const counter = (window as TapCounter).krabTaps;
    counter?.stop();
    return counter?.count ?? null;
  });
  expect(taps, 'the tap counter survives the steps').not.toBeNull();
  return taps ?? 0;
};

type SeededTrip = {
  id: string;
  startedAt: number;
  endedAt: number | null;
  pots: number;
  collected: number;
  firstPlacement?: Pick<
    Drop,
    'position' | 'noPosition' | 'alarm' | 'correction'
  >;
};

const seededTrip = ({
  id,
  startedAt,
  endedAt,
  pots,
  collected,
  firstPlacement
}: SeededTrip) => {
  const gear = Array.from({ length: pots }, (_, index) => ({
    id: `${id}-pot-${String(index + 1)}`,
    kind: 'pot',
    number: index + 1
  }));
  return {
    id,
    startedAt,
    endedAt,
    gear,
    drops: gear.map((item, index) => ({
      id: `${id}-drop-${String(index + 1)}`,
      gearId: item.id,
      placedAt: startedAt + index * 1000,
      position: null,
      noPosition: 'skipped',
      collectedAt:
        index < collected ? startedAt + 60 * 60 * 1000 + index * 1000 : null,
      catch: null,
      label: '',
      bait: '',
      depthFt: null,
      notes: '',
      ...(index === 0 && firstPlacement)
    })),
    next: { pot: pots + 1, net: 1 }
  };
};

export const seedTrips = async (page: Page, trips: readonly SeededTrip[]) => {
  await expect(
    page.getByRole('button', { name: 'Turn on location' })
  ).toBeVisible();
  await expect(page.getByText('Loading trip')).toBeHidden();
  await page.evaluate(
    (stored) =>
      new Promise<void>((seeded, failed) => {
        const request = indexedDB.open('krab');
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction('trips', 'readwrite');
          for (const trip of stored) tx.objectStore('trips').put(trip);
          tx.oncomplete = () => {
            db.close();
            seeded();
          };
          tx.onabort = () => {
            db.close();
            failed(new Error('seeding aborted'));
          };
        };
        request.onerror = () => {
          failed(new Error('could not open krab'));
        };
      }),
    trips.map(seededTrip)
  );
  await page.reload();
};
