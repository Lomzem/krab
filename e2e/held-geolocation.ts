import type { BrowserContext, Page } from '@playwright/test';

type Fix = { latitude: number; longitude: number; accuracy?: number };

type HeldFix = {
  deliverFix?: PositionCallback;
  failLocation?: PositionErrorCallback;
  fixAges?: boolean;
};

function installReceiver(source: 'browser' | 'held') {
  const geo = (navigator as Partial<Navigator>).geolocation;
  if (!geo) return;
  const watch = geo.watchPosition.bind(geo);
  const clear = geo.clearWatch.bind(geo);
  const held = window as HeldFix;
  const sample = (coords: GeolocationCoordinates) =>
    ({ coords, timestamp: Date.now() }) as GeolocationPosition;
  let last: GeolocationCoordinates | null = null;

  geo.getCurrentPosition = (success) => {
    if (!last || held.fixAges) return;
    const position = sample(last);
    queueMicrotask(() => {
      success(position);
    });
  };
  geo.watchPosition = (success, error, options) => {
    const deliver: PositionCallback = (position) => {
      last = position.coords;
      success(position);
    };
    const fail: PositionErrorCallback = (failure) => {
      last = null;
      error?.(failure);
    };
    if (source === 'browser') {
      return watch(
        ({ coords }) => {
          deliver(sample(coords));
        },
        fail,
        options
      );
    }
    held.deliverFix = deliver;
    held.failLocation = fail;
    return 1;
  };
  geo.clearWatch = (id) => {
    last = null;
    if (source === 'browser') clear(id);
    else {
      held.deliverFix = undefined;
      held.failLocation = undefined;
    }
  };
}

export const stationaryFixes = (context: BrowserContext) =>
  context.addInitScript(installReceiver, 'browser' as const);

export const holdFixes = (page: Page) =>
  page.addInitScript(installReceiver, 'held' as const);

export const letFixAge = async (page: Page) => {
  const ages = () => {
    (window as HeldFix).fixAges = true;
  };
  await page.addInitScript(ages);
  await page.evaluate(ages);
};

export const deliverFix = (page: Page, fix: Fix, at?: Date) =>
  page.evaluate(
    ({ coords, timestamp }) => {
      (window as HeldFix).deliverFix?.({
        coords,
        timestamp: timestamp ?? Date.now()
      } as GeolocationPosition);
    },
    {
      coords: { accuracy: 5, ...fix },
      timestamp: at?.getTime()
    }
  );

const failLocation = (page: Page, code: 1 | 2 | 3) =>
  page.evaluate((failure) => {
    (window as HeldFix).failLocation?.({
      code: failure,
      message: 'failed',
      PERMISSION_DENIED: 1,
      POSITION_UNAVAILABLE: 2,
      TIMEOUT: 3
    });
  }, code);

export const denyLocation = (page: Page) => failLocation(page, 1);

export const loseSignal = (page: Page, code: 2 | 3) => failLocation(page, code);
