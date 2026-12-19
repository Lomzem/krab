import { expect, type Locator } from '@playwright/test';

const choiceFaces = (days: Locator) =>
  days.getByRole('radio').evaluateAll((choices) =>
    choices.map((choice) => {
      const box = choice.getBoundingClientRect();
      const range = document.createRange();
      const text = document.createTreeWalker(choice, NodeFilter.SHOW_TEXT);
      const offsets = [];
      while (text.nextNode()) {
        if (!text.currentNode.textContent?.trim()) continue;
        range.selectNodeContents(text.currentNode);
        for (const line of range.getClientRects()) {
          offsets.push(line.left + line.width / 2 - (box.left + box.width / 2));
        }
      }
      return {
        name: choice.textContent.trim(),
        checked: choice.getAttribute('aria-checked') === 'true',
        fill: getComputedStyle(choice).backgroundColor,
        offsets,
        box: {
          left: box.left,
          top: box.top,
          width: box.width,
          height: box.height
        }
      };
    })
  );

export const chooseDays = async (days: Locator, name: string) => {
  await days.scrollIntoViewIfNeeded();
  const before = await choiceFaces(days);
  await days.getByRole('radio', { name, exact: true }).check();
  await expect(days.getByRole('radio', { checked: true })).toHaveAccessibleName(
    name
  );
  const after = await choiceFaces(days);
  expect(
    after.map((choice) => choice.box),
    'choosing days moves no choice'
  ).toEqual(before.map((choice) => choice.box));
  expect(
    new Set(after.map(({ box }) => box.top)).size,
    'day choices share one row'
  ).toBe(1);
  const selected = after.find((choice) => choice.checked);
  for (const choice of after) {
    if (!choice.checked) expect(choice.fill).not.toBe(selected?.fill);
    expect(choice.offsets, choice.name).toHaveLength(1);
    expect(Math.abs(choice.offsets[0]), choice.name).toBeLessThanOrEqual(1);
  }
};
