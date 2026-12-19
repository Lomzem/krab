import { watchVisibility } from '#lib/shared/page-visibility.js';

const RETRY_MS = 1000;

const holdScreenAwake = () => {
  let wanted = true;
  let visible = false;
  let pending = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let lock: WakeLockSentinel | null = null;

  const release = () => {
    clearTimeout(retry);
    retry = undefined;
    const current = lock;
    lock = null;
    void current?.release().catch(() => undefined);
  };

  const request = () => {
    if (
      !wanted ||
      pending ||
      document.visibilityState !== 'visible' ||
      (lock && !lock.released)
    )
      return;
    pending = true;
    navigator.wakeLock.request('screen').then(
      (sentinel) => {
        pending = false;
        lock = sentinel;
        sentinel.addEventListener('release', request, { once: true });
        if (!wanted || !visible) release();
      },
      () => {
        pending = false;
        if (wanted && visible && retry === undefined) {
          retry = setTimeout(request, RETRY_MS);
        }
      }
    );
  };

  const unwatch = watchVisibility((now) => {
    if (visible === now) return;
    visible = now;
    if (visible) request();
    else release();
  });

  return () => {
    wanted = false;
    unwatch();
    release();
  };
};

export const keepScreenAwakeWhile = (needed: () => boolean) => {
  const active = $derived(needed());
  $effect(() => {
    if (!active || !('wakeLock' in navigator)) return;
    return holdScreenAwake();
  });
};
