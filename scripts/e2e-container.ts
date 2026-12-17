import { spawnSync } from 'node:child_process';
import { userInfo } from 'node:os';
import { missingPlaywrightImage, playwrightImage } from './playwright-image';

const run = (command: string, args: string[]) =>
  spawnSync(command, args, { stdio: 'inherit' }).status ?? 1;

const skipNextBuild = '--skip-next-build';
const args = process.argv.slice(2);
const buildsNext = !args.includes(skipNextBuild);
const playwrightArgs = args.filter((arg) => arg !== skipNextBuild);

const FORWARDED_ENV = [
  'PUBLIC_CLERK_PUBLISHABLE_KEY',
  'PUBLIC_CONVEX_URL',
  'PUBLIC_GOOGLE_SIGN_IN',
  'PUBLIC_FACEBOOK_SIGN_IN'
] as const;

const forwardedEnvArgs = () =>
  FORWARDED_ENV.flatMap((name) => {
    const value = process.env[name];
    return value === undefined ? [] : ['--env', `${name}=${value}`];
  });

const test = (image: string) => {
  const build = run('bun', ['run', 'build']);
  if (build !== 0) return build;
  const next = buildsNext ? run('bun', ['run', 'build:next']) : 0;
  if (next !== 0) return next;
  const { uid, gid } = userInfo();
  return run('docker', [
    'run',
    '--rm',
    '--ipc=host',
    '--user',
    `${String(uid)}:${String(gid)}`,
    '--env',
    'HOME=/tmp',
    '--env',
    'NPM_CONFIG_UPDATE_NOTIFIER=false',
    ...forwardedEnvArgs(),
    '--volume',
    `${process.cwd()}:/work`,
    '--workdir',
    '/work',
    image,
    'npx',
    'playwright',
    'test',
    ...playwrightArgs
  ]);
};

const image = playwrightImage();
if (image === null) {
  console.error(missingPlaywrightImage);
  process.exitCode = 1;
} else {
  process.exitCode = test(image);
}
