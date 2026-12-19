import type { BrowserContext, Page } from '@playwright/test';

type Fix = { latitude: number; longitude: number; accuracy?: number };

type HeldFix = {
  deliverFix?: PositionCallback;
  failLocation?: PositionErrorCallback;
  fixAges?: boolean;
};

export const stationaryFixes = (context: BrowserContext) =>
  context.addInitScript(() => {
    const geo = (navigator as Partial<Navigator>).geolocation;
    if (!geo) return;
    const watch = geo.watchPosition.bind(geo);
    const request = geo.getCurrentPosition.bind(geo);
    const sample =
      (success: PositionCallback): PositionCallback =>
      ({ coords }) => {
        success({ coords, timestamp: Date.now() } as GeolocationPosition);
      };
    geo.watchPosition = (success, error, options) =>
      watch(sample(success), error, options);
    geo.getCurrentPosition = (success, error, options) => {
      request(sample(success), error, options);
    };
  });

export const holdFixes = (page: Page) =>
  page.addInitScript(() => {
    const held = window as HeldFix;
    let last: GeolocationCoordinates | null = null;
    navigator.geolocation.getCurrentPosition = (success) => {
      if (last && !held.fixAges) {
        const position = { coords: last, timestamp: Date.now() };
        queueMicrotask(() => {
          success(position as GeolocationPosition);
        });
      }
    };
    navigator.geolocation.watchPosition = (success, error) => {
      held.deliverFix = (position) => {
        last = position.coords;
        success(position);
      };
      held.failLocation = (failure) => {
        last = null;
        error?.(failure);
      };
      return 1;
    };
    navigator.geolocation.clearWatch = () => {
      held.deliverFix = undefined;
      held.failLocation = undefined;
    };
  });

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
