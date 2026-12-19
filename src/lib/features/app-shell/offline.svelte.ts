import { dev } from '$app/env';

const WORKER = '/service-worker.js';

type Status = 'ready' | 'failed' | null;

const activated = (worker: ServiceWorker) =>
  new Promise<void>((resolve) => {
    const check = () => {
      if (worker.state !== 'activated' && worker.state !== 'redundant') return;
      worker.removeEventListener('statechange', check);
      resolve();
    };
    worker.addEventListener('statechange', check);
    check();
  });

const checkController = async (repair = false): Promise<Status> => {
  const worker = navigator.serviceWorker.controller;
  if (!worker || worker.scriptURL !== new URL(WORKER, location.href).href)
    return 'failed';
  const { port1, port2 } = new MessageChannel();
  const ready = await new Promise<boolean>((resolve) => {
    const timeout = setTimeout(resolve, repair ? 30_000 : 3_000, false);
    port1.onmessage = (event: MessageEvent<unknown>) => {
      clearTimeout(timeout);
      resolve(event.data === true);
    };
    worker.postMessage(repair ? 'retry-offline' : 'check-offline', [port2]);
  });
  port1.close();
  return ready && navigator.serviceWorker.controller === worker
    ? 'ready'
    : 'failed';
};

const install = async (): Promise<Status> => {
  const registration = await navigator.serviceWorker
    .register(WORKER, { type: 'module' })
    .catch(() => null);
  if (registration === null) return checkController();
  if (!(registration instanceof ServiceWorkerRegistration)) return null;
  const worker =
    registration.active ?? registration.installing ?? registration.waiting;
  if (worker) await activated(worker);
  return checkController();
};

export class OfflineAccess {
  status = $state<Status | 'retrying' | 'repaired'>(null);
  #pending: Promise<Status> | null = null;

  start(onFailure: () => void) {
    if (dev || !('serviceWorker' in navigator)) return;
    const begin = () => {
      void install()
        .catch(() => 'failed' as const)
        .then((status) => {
          this.status = status;
          if (status === 'failed') onFailure();
        });
    };
    if (document.readyState === 'complete') begin();
    else window.addEventListener('load', begin, { once: true });
    return () => {
      window.removeEventListener('load', begin);
    };
  }

  async refresh(retry = false) {
    if (!this.status || this.status === 'retrying') return;
    if (!retry && this.#pending) return;
    if (retry) this.status = 'retrying';
    else if (this.status === 'repaired') this.status = 'ready';
    const result =
      retry && !navigator.serviceWorker.controller
        ? install()
        : checkController(retry);
    this.#pending = result;
    const status = await result.catch(() => 'failed' as const);
    if (this.#pending !== result) return;
    this.#pending = null;
    this.status = retry && status === 'ready' ? 'repaired' : status;
  }
}
