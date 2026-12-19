#!/usr/bin/env bun
import {
  expect,
  test as base,
  type PlaywrightTestOptions,
  type TestInfo
} from '@playwright/test';
import { writeFileSync } from 'node:fs';
import {
  serveProviders,
  test as fixtureProviders,
  type Providers
} from '../../e2e/fixtures';
import { stationaryFixes } from '../../e2e/held-geolocation';
import { doctor } from './doctor';

export { expect };

export type ProviderSource = { liveProviders: boolean };

type Doctor = { doctorReceipt: ReturnType<typeof doctor> };

const runDoctor = async (
  { baseURL }: Pick<PlaywrightTestOptions, 'baseURL'>,
  use: (receipt: Doctor['doctorReceipt']) => Promise<void>,
  info: TestInfo
) => {
  const receipt = doctor();
  expect(baseURL).toBe(`http://127.0.0.1:${String(receipt.port)}`);
  writeFileSync(
    info.outputPath('doctor.json'),
    JSON.stringify(receipt, null, 2)
  );
  await use(receipt);
};

export const test = base.extend<
  ProviderSource & Doctor & { providers: Providers | null }
>({
  liveProviders: [true, { option: true }],
  serviceWorkers: async ({ liveProviders }, use) => {
    await use(liveProviders ? 'allow' : 'block');
  },
  doctorReceipt: [runDoctor, { auto: true }],
  providers: [
    async ({ context, liveProviders }, use) => {
      await stationaryFixes(context);
      if (liveProviders) await use(null);
      else await serveProviders(context, use);
    },
    { auto: true }
  ]
});

export const testWithFixtureProviders = fixtureProviders.extend<Doctor>({
  doctorReceipt: [runDoctor, { auto: true }]
});
