import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page } from '@playwright/test';
import { animationsSettled } from './settled';

const WCAG_22_AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const luminance = (color: string) => {
  expect(color).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
  const [r = 0, g = 0, b = 0] = (color.match(/\d+/g) ?? []).map((channel) => {
    const value = Number(channel) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export const contrastRatio = (foreground: string, background: string) => {
  const ink = luminance(foreground);
  const fill = luminance(background);
  return (Math.max(ink, fill) + 0.05) / (Math.min(ink, fill) + 0.05);
};

export const expectAccessibleInBothThemes = async (page: Page) => {
  const callerScheme = await page.evaluate(() =>
    matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  );
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await animationsSettled(page);
    const { violations } = await new AxeBuilder({ page })
      .withTags(WCAG_22_AA)
      .analyze();
    expect(violations, `${colorScheme} theme`).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: callerScheme });
  await animationsSettled(page);
};

export const expectOnlyConfirmation = async (page: Page, title: string) => {
  const active = page.locator(':not([inert], [inert] *)');
  await expect(page.getByRole('dialog').and(active)).toHaveCount(0);
  await expect(page.getByRole('alertdialog').and(active)).toHaveAccessibleName(
    title
  );
  await expect(page.getByRole('heading').and(active)).toHaveText([title]);
};

type FocusStop = 'dialog' | 'outside the page' | 'page behind';

export const expectFocusTrapped = async (page: Page, dialog: Locator) => {
  const controls = dialog.getByRole('button');
  const focusStop = () =>
    dialog.evaluate((element): FocusStop => {
      const focused = document.activeElement;
      if (focused === null || focused === document.body) {
        return 'outside the page';
      }
      return element.contains(focused) ? 'dialog' : 'page behind';
    });
  const crossFrom = async (control: Locator, key: string) => {
    await control.focus();
    const stops: FocusStop[] = [];
    for (let press = 0; press < 3; press += 1) {
      await page.keyboard.press(key);
      stops.push(await focusStop());
    }
    expect(stops, `${key} across the dialog's edge`).not.toContain(
      'page behind'
    );
    expect(stops.at(-1), `${key} returns to the dialog`).toBe('dialog');
  };
  await crossFrom(controls.first(), 'Shift+Tab');
  await crossFrom(controls.last(), 'Tab');
};
