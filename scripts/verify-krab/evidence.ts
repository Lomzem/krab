#!/usr/bin/env bun
import {
  expect,
  type Locator,
  type Page,
  type TestInfo
} from '@playwright/test';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import type { Trip } from '../../src/lib/features/trip/index';

export const installClockWithoutSheetSprings = async (
  page: Page,
  time?: Date
) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time });
};

export const expectDoctorReceipt = (info: TestInfo) => {
  const receipt: unknown = JSON.parse(
    readFileSync(info.outputPath('doctor.json'), 'utf8')
  );
  const scratch =
    process.env['KRAB_VERIFY_SCRATCH'] ?? 'test-results/verify-krab-lock';
  const pid = readFileSync(`${scratch}/preview-pid`, 'utf8');
  expect(receipt).toMatchObject({
    pid,
    command: readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' '),
    port: 4173
  });
};

export const readTrips = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<Trip[]>((resolve, reject) => {
        const request = indexedDB.open('krab');
        request.onupgradeneeded = () => {
          request.transaction?.abort();
        };
        request.onerror = () => {
          reject(new Error('Cannot read Krab IndexedDB'));
        };
        request.onsuccess = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains('trips')) {
            db.close();
            reject(new Error('Krab IndexedDB has no trips store'));
            return;
          }
          const read = db
            .transaction('trips', 'readonly')
            .objectStore('trips')
            .getAll();
          read.onsuccess = () => {
            resolve(read.result as Trip[]);
            db.close();
          };
          read.onerror = () => {
            reject(new Error('Cannot read trips'));
            db.close();
          };
        };
      })
  );

const visibleAtRest = (element: Element) =>
  element.checkVisibility({
    opacityProperty: true,
    visibilityProperty: true
  }) &&
  !element
    .getAnimations()
    .some(
      (animation) =>
        animation.timeline === document.timeline &&
        animation.playState === 'running' &&
        Number.isFinite(animation.effect?.getComputedTiming().endTime)
    );

const waitForPaint = async (page: Page) => {
  for (let frame = 0; frame < 2; frame++) {
    const previous = await page.evaluate(() => document.timeline.currentTime);
    await page.waitForFunction(
      (time) => document.timeline.currentTime !== time,
      previous
    );
  }
};

export const recorder = (
  page: Page,
  info: TestInfo,
  feature: string,
  entry: string
) => ({
  log: (action: string) => {
    appendFileSync(
      info.outputPath('actions.jsonl'),
      JSON.stringify({
        at: new Date().toISOString(),
        feature,
        entry,
        action
      }) + '\n'
    );
  },
  capture: async (name: string, target?: Locator) => {
    if (target) {
      await expect(target).toBeInViewport();
      await expect.poll(() => target.evaluate(visibleAtRest)).toBe(true);
    }
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await waitForPaint(page);
    await page.screenshot({
      path: info.outputPath(`${name}.png`),
      animations: 'disabled'
    });
    writeFileSync(
      info.outputPath(`${name}.state.json`),
      JSON.stringify(
        {
          feature,
          entry,
          state: name,
          project: info.project.name,
          browser: page.context().browser()?.version(),
          viewport: page.viewportSize(),
          rendering: await page.evaluate(() => ({
            dark: matchMedia('(prefers-color-scheme: dark)').matches,
            pixelRatio: devicePixelRatio,
            documentWidth: document.documentElement.scrollWidth,
            viewportWidth: innerWidth
          }))
        },
        null,
        2
      )
    );
    writeFileSync(
      info.outputPath(`${name}.aria.txt`),
      await page.locator('body').ariaSnapshot()
    );
  },
  keep: (name: string, value: unknown) => {
    writeFileSync(info.outputPath(name), JSON.stringify(value, null, 2));
  }
});
