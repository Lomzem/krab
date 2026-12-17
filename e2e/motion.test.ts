import type { Page } from '@playwright/test';
import { expect, test, toastOf } from './fixtures';
import { animationsSettled } from './settled';

type Recorded = Window & {
  toastFrames: { top: number; opacity: number; moving: boolean }[];
  sheetTops: number[];
  sheetDuration: number;
};

const recordMotion = (page: Page) =>
  page.addInitScript(() => {
    const recorded = window as unknown as Recorded;
    recorded.toastFrames = [];
    recorded.sheetTops = [];
    recorded.sheetDuration = 0;
    const sample = (element: Element, moving: boolean) => {
      const top = element.getBoundingClientRect().top;
      if (element.matches('[role="dialog"]')) {
        recorded.sheetTops.push(Math.round(top));
        return;
      }
      const opacity = Number(getComputedStyle(element).opacity);
      if (opacity > 0 || moving)
        recorded.toastFrames.push({ top, opacity, moving });
    };
    const sampled = new WeakSet<Element>();
    const sampleMidpoint = (target: Element, animations: Animation[]) => {
      const times = animations.map(({ currentTime, startTime }) => ({
        currentTime,
        startTime
      }));
      for (const animation of animations)
        animation.currentTime =
          Number(animation.effect?.getComputedTiming().endTime) / 2;
      sample(target, true);
      animations.forEach((animation, i) => {
        const { currentTime, startTime } = times[i];
        if (startTime !== null) animation.startTime = startTime;
        else animation.currentTime = currentTime;
      });
    };
    const observe = () => {
      const target =
        document.querySelector('[role="dialog"]') ??
        document.querySelector('[aria-label="Messages"] li');
      if (!target?.checkVisibility()) return;
      const animations = target
        .getAnimations({ subtree: true })
        .filter(
          (animation) =>
            animation.timeline === document.timeline &&
            animation.playState === 'running' &&
            Number.isFinite(animation.effect?.getComputedTiming().endTime)
        );
      if (target.matches('[role="dialog"]') && animations.length > 0) {
        const duration = Math.max(
          ...animations.map((animation) =>
            Number(animation.effect?.getComputedTiming().duration)
          )
        );
        if (Number.isFinite(duration))
          recorded.sheetDuration = Math.max(recorded.sheetDuration, duration);
      }
      sample(target, animations.length > 0);
      if (!animations.length || sampled.has(target)) return;
      sampled.add(target);
      sampleMidpoint(target, animations);
    };
    new MutationObserver(observe).observe(document, {
      childList: true,
      subtree: true,
      attributes: true
    });
    const frame = () => {
      observe();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });

function sheetMoving() {
  const sheet = document.querySelector('[role="dialog"]');
  if (!sheet) return true;
  return sheet
    .getAnimations()
    .some(
      (animation) =>
        animation.timeline === document.timeline &&
        animation.playState === 'running'
    );
}

const sheetAtRest = (page: Page) =>
  expect.poll(() => page.evaluate(sheetMoving)).toBe(false);

const sheetTops = (page: Page) =>
  page.evaluate(() => (window as unknown as Recorded).sheetTops);

const sheetDuration = (page: Page) =>
  page.evaluate(() => (window as unknown as Recorded).sheetDuration);

const restingTop = (page: Page) =>
  page
    .getByRole('dialog')
    .evaluate((sheet) => Math.round(sheet.getBoundingClientRect().top));

const shownAfterDone = async () => {
  const sheet = document.querySelector('[role="dialog"]');
  const done = [...(sheet?.querySelectorAll('button') ?? [])].find(
    (button) => button.textContent.trim() === 'Done'
  );
  done?.click();
  for (let frame = 0; frame < 2; frame++)
    await new Promise(requestAnimationFrame);
  const backdrop = document.querySelector('[data-slot="drawer-backdrop"]');
  return (
    (sheet?.checkVisibility() ?? false) ||
    (backdrop?.checkVisibility() ?? false)
  );
};

const drop = async (page: Page) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Turn on location' }).click();
  await expect(page.getByText('Finding position')).toBeHidden();
  await page.getByRole('button', { name: 'Drop pot' }).click();
  await expect(toastOf(page)).toContainText('Pot 1 dropped');
};

const toastEntry = async (page: Page) => {
  await recordMotion(page);
  await drop(page);
  await animationsSettled(page);
  await expect(toastOf(page)).toHaveCSS('opacity', '1');
  return toastOf(page).evaluate(async (toast) => {
    await new Promise(requestAnimationFrame);
    return {
      top: toast.getBoundingClientRect().top,
      frames: (window as unknown as Recorded).toastFrames
    };
  });
};

const openFilter = async (page: Page) => {
  const mapArea = page.getByRole('region', { name: 'Map', exact: true });
  await mapArea.getByRole('button', { name: /^Filter/ }).click();
  await expect(
    page.getByRole('dialog').getByRole('heading', { name: 'Map filter' })
  ).toBeVisible();
  await expect(page.getByRole('dialog')).toBeInViewport();
};

test('the Drop toast rises as it fades in and the Filter sheet slides up', async ({
  page
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const { top, frames } = await toastEntry(page);
  expect(
    frames.some(
      (frame) => frame.top > top && frame.opacity > 0 && frame.opacity < 1
    )
  ).toBe(true);

  await openFilter(page);
  await sheetAtRest(page);
  const rest = await restingTop(page);
  const tops = await sheetTops(page);
  expect(tops[0]).toBeGreaterThan(rest);
  expect(tops.some((top) => top > rest && top < (tops[0] ?? rest))).toBe(true);
  const duration = await sheetDuration(page);
  expect(duration).toBeGreaterThan(0);
  expect(duration).toBeLessThanOrEqual(250);
  await expect(page.locator('[data-slot="drawer-backdrop"]')).toHaveCSS(
    'opacity',
    '1'
  );
});

for (const reducedMotion of ['no-preference', 'reduce'] as const)
  test(`with reduced motion ${reducedMotion}, a closing Filter sheet leaves at once`, async ({
    page
  }) => {
    await page.emulateMedia({ reducedMotion });
    await drop(page);
    await openFilter(page);
    await animationsSettled(page);
    await sheetAtRest(page);

    const shownAfterClose = await page.evaluate(shownAfterDone);

    expect(shownAfterClose).toBe(false);
  });

test('under reduced motion the Drop toast and the Filter sheet appear at once', async ({
  page
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const { top, frames } = await toastEntry(page);
  expect(frames.length).toBeGreaterThan(0);
  for (const frame of frames)
    expect(frame).toEqual({ top, opacity: 1, moving: false });

  await openFilter(page);
  await sheetAtRest(page);
  const rest = await restingTop(page);
  expect(new Set(await sheetTops(page))).toEqual(new Set([rest]));
});
