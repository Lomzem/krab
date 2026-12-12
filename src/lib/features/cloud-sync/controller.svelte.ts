import { Effect, Result } from 'effect';
import type { TripSync } from '#lib/features/trip/index.js';
import { readSetting, writeSetting } from '#lib/shared/local-setting.js';
import {
  clerkAuth,
  takeSocialReturn,
  type Provider,
  type AuthFailed,
  type AuthProblem,
  type CloudAuth,
  type Identity
} from './clerk';
import { convexTransport } from './convex';
import { SyncEngine, type EngineState, type SyncPhase } from './engine';
import { syncFailed, type SyncTransport } from './transport';

const SIGNED_IN = 'krab-cloud-sync';

export type CloudStatus =
  | { kind: 'unconfigured' }
  | { kind: 'signed-out' }
  | { kind: 'signed-in'; email: string; phase: SyncPhase; pending: number };

export type CloudConfig = { clerkKey: string; convexUrl: string };

export type CloudParts = {
  auth: CloudAuth;
  transport: SyncTransport;
  remembered: () => string | null;
  remember: (email: string | null) => void;
};

const present = (value: string | undefined) =>
  value !== undefined && value.trim() !== '' ? value.trim() : null;

export const cloudConfig = (): CloudConfig | null => {
  const clerkKey = present(import.meta.env.PUBLIC_CLERK_PUBLISHABLE_KEY);
  const convexUrl = present(import.meta.env.PUBLIC_CONVEX_URL);
  return clerkKey && convexUrl ? { clerkKey, convexUrl } : null;
};

const browserParts = (config: CloudConfig): CloudParts => ({
  auth: clerkAuth(config.clerkKey),
  transport: convexTransport(config.convexUrl),
  remembered: () => readSetting(SIGNED_IN),
  remember: (email) => {
    writeSetting(SIGNED_IN, email ?? '');
  }
});

const timers = {
  now: () => Date.now(),
  set: (wake: () => void, ms: number) => setTimeout(wake, ms),
  clear: (handle: unknown) => {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  }
};

const resultOf = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.runPromise(Effect.result(effect));

export class CloudSync {
  status = $state.raw<CloudStatus>({ kind: 'unconfigured' });
  readonly providers: readonly Provider[];
  readonly returningProvider: Provider | null;
  readonly #parts: CloudParts | null;
  readonly #trips: TripSync;
  readonly #engine: SyncEngine | null;
  #pending = 0;
  #restored = false;

  constructor(trips: TripSync, parts: CloudParts | null) {
    this.#trips = trips;
    this.#parts = parts;
    this.#engine = parts && this.#engineFor(parts);
    const providers: Provider[] = [];
    if (parts && import.meta.env.PUBLIC_GOOGLE_SIGN_IN === 'true')
      providers.push('google');
    if (parts && import.meta.env.PUBLIC_FACEBOOK_SIGN_IN === 'true')
      providers.push('facebook');
    this.providers = providers;
    this.returningProvider = takeSocialReturn(providers);
    if (!parts) return;
    const email = parts.remembered();
    this.status = email
      ? { kind: 'signed-in', email, phase: 'syncing', pending: 0 }
      : { kind: 'signed-out' };
  }

  static fromEnv(trips: TripSync) {
    const config = cloudConfig();
    return new CloudSync(trips, config && browserParts(config));
  }

  #engineFor(parts: CloudParts) {
    return new SyncEngine({
      trips: this.#trips,
      transport: parts.transport,
      token: () =>
        Effect.mapError(parts.auth.getToken(), (failure) =>
          syncFailed(failure.problem === 'offline' ? 'offline' : 'failed')
        ),
      timers,
      random: Math.random,
      batchId: () => crypto.randomUUID(),
      changed: (state) => {
        this.#show(state);
      }
    });
  }

  #show(state: EngineState) {
    this.#pending = state.pending;
    const status = this.status;
    if (status.kind !== 'signed-in') return;
    this.status = { ...status, phase: state.phase, pending: state.pending };
  }

  connect() {
    if (this.status.kind === 'signed-in') void this.#restore();
    const resume = () => {
      if (document.visibilityState !== 'visible') return;
      if (!this.#restored && this.status.kind === 'signed-in') {
        void this.#restore();
        return;
      }
      void this.#engine?.resumed();
    };
    window.addEventListener('online', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      window.removeEventListener('online', resume);
      document.removeEventListener('visibilitychange', resume);
      this.#engine?.stop();
    };
  }

  async #restore() {
    const parts = this.#parts;
    if (!parts) return;
    const restored = await resultOf(parts.auth.restoreSession());
    const status = this.status;
    if (status.kind !== 'signed-in') return;
    if (Result.isFailure(restored)) {
      this.status = {
        ...status,
        phase: restored.failure.problem === 'offline' ? 'offline' : 'error'
      };
      return;
    }
    if (!restored.success) {
      parts.remember(null);
      this.status = { kind: 'signed-out' };
      return;
    }
    this.#begin(restored.success.userId, restored.success.email);
  }

  #begin(userId: string, email: string) {
    this.#restored = true;
    this.#parts?.remember(email);
    this.status = {
      kind: 'signed-in',
      email,
      phase: 'syncing',
      pending: this.#pending
    };
    void this.#engine?.start(userId);
  }

  wrote(pending: number) {
    this.#engine?.wrote(pending);
  }

  tripEnded() {
    void this.#engine?.tripEnded();
  }

  syncNow() {
    if (!this.#restored && this.status.kind === 'signed-in') {
      return this.#restore();
    }
    return this.#engine?.syncNow() ?? Promise.resolve();
  }

  async sendCode(email: string): Promise<AuthProblem | null> {
    if (!this.#parts) return 'failed';
    const sent = await resultOf(this.#parts.auth.sendCode(email));
    return Result.isFailure(sent) ? sent.failure.problem : null;
  }

  async startSocial(provider: Provider): Promise<AuthProblem | null> {
    if (
      !this.providers.includes(provider) ||
      !this.#parts ||
      this.status.kind !== 'signed-out'
    )
      return 'failed';
    const result = await resultOf(this.#parts.auth.startSocial(provider));
    return Result.isFailure(result) ? result.failure.problem : null;
  }

  async finishSocial(): Promise<AuthProblem | null> {
    if (
      !this.returningProvider ||
      !this.#parts ||
      this.status.kind !== 'signed-out'
    )
      return 'failed';
    return this.#signIn(this.#parts.auth.finishSocial());
  }

  async verifyCode(code: string): Promise<AuthProblem | null> {
    if (!this.#parts) return 'failed';
    return this.#signIn(this.#parts.auth.verifyCode(code));
  }

  async #signIn(
    attempt: Effect.Effect<Identity, AuthFailed>
  ): Promise<AuthProblem | null> {
    const verified = await resultOf(attempt);
    if (Result.isFailure(verified)) return verified.failure.problem;
    this.#begin(verified.success.userId, verified.success.email);
    return null;
  }

  async signOut() {
    const parts = this.#parts;
    if (!parts) return;
    this.#engine?.stop();
    this.#restored = false;
    parts.remember(null);
    this.status = { kind: 'signed-out' };
    await resultOf(parts.auth.signOut());
    await resultOf(this.#trips.resetSyncState(null));
  }
}
