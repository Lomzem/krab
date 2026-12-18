import { Effect, Exit, Result } from 'effect';
import type { TripSync } from '#lib/features/trip/index.js';
import {
  accountChanged,
  accountMarker,
  clearAttempt,
  consumeAttempt,
  remember,
  rememberedEmail,
  rememberedUserId,
  socialReturn
} from './account';
import {
  clerkAuth,
  type Provider,
  type AuthFailed,
  type AuthProblem,
  type CloudAuth,
  type Identity
} from './clerk';
import { convexTransport } from './convex';
import { SyncEngine, type EngineState, type SyncPhase } from './engine';
import { syncFailed, type SyncTransport } from './transport';

type Session =
  | 'anonymous'
  | 'checking'
  | 'no-session'
  | 'remembered'
  | 'verified'
  | 'expired'
  | 'leaving'
  | 'retry';

export type CloudStatus =
  | { kind: 'unconfigured' }
  | { kind: 'signed-out' }
  | { kind: 'signed-in'; email: string; phase: SyncPhase; pending: number };

export type CloudConfig = { clerkKey: string; convexUrl: string };

export type CloudSyncOptions = {
  readonly sharedConvexUrl?: string | null;
};

export type BeforeSignInHook = (userId: string) => Promise<void> | void;

export type CloudParts = {
  auth: CloudAuth;
  transport: SyncTransport;
};

const present = (value: string | undefined) =>
  value !== undefined && value.trim() !== '' ? value.trim() : null;

export const sharedConvexUrl = (): string | null =>
  present(import.meta.env.PUBLIC_CONVEX_URL);

export const cloudConfig = (): CloudConfig | null => {
  const clerkKey = present(import.meta.env.PUBLIC_CLERK_PUBLISHABLE_KEY);
  const convexUrl = sharedConvexUrl();
  return clerkKey && convexUrl ? { clerkKey, convexUrl } : null;
};

const isBlockedAccountMarker = (marker: string): boolean =>
  marker.startsWith('active:') ||
  marker === 'legacy' ||
  marker === 'expired' ||
  marker.startsWith('leaving:');

const browserParts = (config: CloudConfig): CloudParts => ({
  auth: clerkAuth(config.clerkKey),
  transport: convexTransport(config.convexUrl)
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
  #callback = $state.raw<ReturnType<typeof socialReturn>>(null);
  #session = $state<Session>('anonymous');
  #userId = $state<string | null>(null);
  #marker = $state('');
  #fenceCount = $state(0);
  #generation = new AbortController();
  #checking: Promise<void> | null = null;
  #authListeners: readonly (() => void)[] = [];
  #signInHooks: readonly BeforeSignInHook[] = [];
  #signOutHooks: readonly (() => Promise<void> | void)[] = [];

  get configured() {
    return this.#parts !== null;
  }
  get accountConfigured() {
    return this.#parts !== null;
  }
  get sharedConfigured() {
    return this.#sharedConfigured;
  }
  get convexUrl(): string | null {
    return this.#convexUrl;
  }
  get canShare() {
    return this.#parts !== null;
  }
  get canJoin() {
    return this.#sharedConfigured;
  }
  get fencing() {
    return this.#fenceCount > 0;
  }
  get hasPendingAccountBoot(): boolean {
    if (!this.#parts) return false;
    if (this.#callback !== null) return true;
    const marker = accountMarker();
    return marker.startsWith('active:') || marker === 'legacy';
  }
  get guestEligible(): boolean {
    if (!this.#sharedConfigured || this.#fenceCount > 0) return false;
    if (!this.#parts) return true;
    if (this.#session !== 'anonymous' && this.#session !== 'no-session') {
      return false;
    }
    if (this.#callback !== null) return false;
    if (isBlockedAccountMarker(this.#marker)) return false;
    if (isBlockedAccountMarker(accountMarker())) return false;
    return true;
  }
  get userId(): string | null {
    return this.#session === 'verified' ? this.#userId : null;
  }
  get rememberedUserId(): string | null {
    if (this.#session === 'verified' && this.#userId !== null) {
      return this.#userId;
    }
    return this.status.kind === 'signed-in' ? rememberedUserId() : null;
  }
  get verified() {
    return this.#session === 'verified' && this.#userId !== null;
  }
  get returningProvider() {
    return this.#callback?.provider ?? null;
  }
  get checking() {
    return this.#session === 'checking';
  }
  get noSession() {
    return this.#session === 'no-session';
  }
  get rememberedOnly() {
    return this.#session === 'remembered';
  }
  get expired() {
    return this.#session === 'expired';
  }
  get signOutFailed() {
    return this.#session === 'retry';
  }

  readonly #parts: CloudParts | null;
  readonly #convexUrl: string | null;
  readonly #sharedConfigured: boolean;
  readonly #trips: TripSync;
  readonly #engine: SyncEngine | null;
  #pending = 0;

  constructor(
    trips: TripSync,
    parts: CloudParts | null,
    options?: CloudSyncOptions
  ) {
    this.#trips = trips;
    this.#parts = parts;
    const resolvedUrl =
      options?.sharedConvexUrl !== undefined
        ? options.sharedConvexUrl
        : sharedConvexUrl();
    this.#convexUrl = resolvedUrl;
    this.#sharedConfigured =
      options?.sharedConvexUrl !== undefined
        ? options.sharedConvexUrl !== null
        : parts !== null || resolvedUrl !== null;
    this.#engine = parts && this.#engineFor(parts);
    const providers: Provider[] = [];
    if (parts && import.meta.env.PUBLIC_GOOGLE_SIGN_IN === 'true')
      providers.push('google');
    if (parts && import.meta.env.PUBLIC_FACEBOOK_SIGN_IN === 'true')
      providers.push('facebook');
    this.providers = providers;
    this.#callback = parts && socialReturn(providers);
    if (parts) this.#follow(accountMarker());
  }

  static fromEnv(trips: TripSync) {
    const config = cloudConfig();
    const convexUrl = sharedConvexUrl();
    return new CloudSync(trips, config && browserParts(config), {
      sharedConvexUrl: convexUrl
    });
  }

  #engineFor(parts: CloudParts) {
    const connected = () => this.#marker === accountMarker();
    const stopped = Effect.fail(syncFailed('unauthorized'));
    return new SyncEngine({
      trips: this.#trips,
      transport: {
        pull: (...args) =>
          connected() ? parts.transport.pull(...args) : stopped,
        push: (...args) =>
          connected() ? parts.transport.push(...args) : stopped
      },
      token: (userId) =>
        parts.auth.getToken(userId).pipe(
          Effect.mapError((failure) =>
            syncFailed(failure.problem === 'offline' ? 'offline' : 'failed')
          ),
          Effect.map((token) => {
            if (token === null && connected()) this.#pause('error');
            return token;
          })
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
    if (this.#session !== 'verified' || status.kind !== 'signed-in') return;
    this.status = { ...status, phase: state.phase, pending: state.pending };
  }

  #invalidate() {
    this.#generation.abort();
    this.#generation = new AbortController();
    this.#engine?.stop();
    this.#checking = null;
  }

  #current(generation: AbortController) {
    return !generation.signal.aborted && this.#marker === accountMarker();
  }

  #notifyAuth() {
    for (const listener of this.#authListeners) listener();
  }

  observeAuth(listener: () => void): () => void {
    this.#authListeners = [...this.#authListeners, listener];
    return () => {
      this.#authListeners = this.#authListeners.filter(
        (other) => other !== listener
      );
    };
  }

  onBeforeSignIn(hook: BeforeSignInHook): () => void {
    this.#signInHooks = [...this.#signInHooks, hook];
    return () => {
      this.#signInHooks = this.#signInHooks.filter((other) => other !== hook);
    };
  }

  onBeforeSignOut(hook: () => Promise<void> | void): () => void {
    this.#signOutHooks = [...this.#signOutHooks, hook];
    return () => {
      this.#signOutHooks = this.#signOutHooks.filter((other) => other !== hook);
    };
  }

  async #runBeforeSignIn(userId: string): Promise<boolean> {
    for (const hook of [...this.#signInHooks]) {
      const ok = await Promise.resolve()
        .then(() => hook(userId))
        .then(
          () => true,
          () => false
        );
      if (!ok) return false;
    }
    return true;
  }

  getToken(userId: string) {
    const parts = this.#parts;
    if (
      !parts ||
      this.#marker !== accountMarker() ||
      this.#session !== 'verified' ||
      this.#userId !== userId
    ) {
      return Effect.succeed<string | null>(null);
    }
    return parts.auth
      .getToken(userId)
      .pipe(
        Effect.mapError((failure) =>
          syncFailed(failure.problem === 'offline' ? 'offline' : 'failed')
        )
      );
  }

  #follow(marker: string) {
    this.#invalidate();
    this.#marker = marker;
    this.#userId = null;
    this.#session = 'anonymous';
    this.status = { kind: 'signed-out' };
    if (marker.startsWith('leaving:')) this.#session = 'retry';
    if (marker === 'expired') this.#session = 'expired';
    if (marker === 'legacy' || marker.startsWith('active:')) {
      this.#session = 'checking';
      this.status = {
        kind: 'signed-in',
        email: rememberedEmail(),
        phase: 'syncing',
        pending: this.#pending
      };
    }
    this.#notifyAuth();
  }

  connect() {
    if (!this.#parts) return () => undefined;
    this.openAccount();
    const resume = () => {
      if (document.visibilityState !== 'visible') return;
      this.openAccount();
      void this.#engine?.resumed();
    };
    const changed = (event: StorageEvent) => {
      if (accountChanged(event.key)) this.openAccount();
    };
    window.addEventListener('storage', changed);
    window.addEventListener('online', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      window.removeEventListener('storage', changed);
      window.removeEventListener('online', resume);
      document.removeEventListener('visibilitychange', resume);
      this.#follow(this.#marker);
    };
  }

  openAccount(force = false) {
    if (!this.#parts) return;
    const marker = accountMarker();
    if (this.#marker !== marker) {
      this.#callback = null;
      this.#follow(marker);
    }
    if (this.#callback || this.signOutFailed || this.#session === 'leaving')
      return;
    if (this.checking || this.rememberedOnly || force) void this.#check();
  }

  #check() {
    if (this.#checking) return this.#checking;
    this.#engine?.stop();
    this.#session = 'checking';
    const checking = this.#restore(this.#generation).finally(() => {
      if (this.#checking === checking) this.#checking = null;
    });
    this.#checking = checking;
    return checking;
  }

  #pause(phase: 'offline' | 'error') {
    this.#engine?.stop();
    this.#userId = null;
    if (this.status.kind !== 'signed-in') {
      this.#session = 'anonymous';
      this.#notifyAuth();
      return;
    }
    this.#session = 'remembered';
    this.status = { ...this.status, phase };
    this.#notifyAuth();
  }

  async #restore(generation: AbortController) {
    const parts = this.#parts;
    if (!parts) return;
    const restored = await resultOf(parts.auth.restoreSession());
    if (!this.#current(generation)) return;
    if (Result.isFailure(restored)) {
      this.#pause(restored.failure.problem === 'offline' ? 'offline' : 'error');
      return;
    }
    const identity = restored.success;
    if (!identity && this.status.kind === 'signed-out') {
      this.#session = this.#marker === 'expired' ? 'expired' : 'no-session';
      return;
    }
    if (
      !identity ||
      (this.#marker.startsWith('active:') &&
        this.#marker.split(':')[2] !== identity.userId)
    ) {
      remember('expired');
      this.#follow('expired');
      return;
    }
    await this.#begin(identity, generation, 'restore');
  }

  async #begin(
    { userId, email }: Identity,
    generation: AbortController,
    source: 'interactive' | 'restore'
  ): Promise<boolean> {
    this.#fenceCount += 1;
    const fenced = await this.#runBeforeSignIn(userId).finally(() => {
      this.#fenceCount = Math.max(0, this.#fenceCount - 1);
    });
    if (!this.#current(generation)) return false;
    if (!fenced) {
      if (source === 'restore') this.#pause('error');
      return false;
    }
    this.#userId = userId;
    this.#session = 'verified';
    this.#callback = null;
    if (!this.#marker.startsWith('active:')) {
      const marker = `active:${crypto.randomUUID()}:${userId}`;
      remember(marker, email);
      this.#marker = accountMarker();
    } else if (email !== rememberedEmail()) {
      remember(this.#marker, email);
    }
    this.status = {
      kind: 'signed-in',
      email,
      phase: 'syncing',
      pending: this.#pending
    };
    this.#notifyAuth();
    void this.#engine?.start(userId);
    return true;
  }

  wrote(pending: number) {
    this.#engine?.wrote(pending);
  }

  tripEnded() {
    void this.#engine?.tripEnded();
  }

  syncNow() {
    if (this.checking || this.rememberedOnly) return this.#check();
    return this.#engine?.syncNow() ?? Promise.resolve();
  }

  async sendCode(email: string): Promise<AuthProblem | null> {
    if (!this.#parts) return 'failed';
    return this.#signIn(this.#parts.auth.sendCode(email));
  }

  async startSocial(provider: Provider): Promise<AuthProblem | null> {
    if (!this.providers.includes(provider) || !this.#parts) return 'failed';
    return this.#signIn(this.#parts.auth.startSocial(provider));
  }

  async finishSocial(): Promise<AuthProblem | null> {
    const callback = this.#callback;
    if (!callback || !this.#parts || this.signOutFailed) return 'failed';
    const generation = this.#generation;
    const taken = await consumeAttempt(callback.provider, callback.marker);
    if (!this.#current(generation) || !taken) {
      this.#callback = null;
      return 'failed';
    }
    const result = await this.#signIn(
      this.#parts.auth.finishSocial(callback.provider)
    );
    this.#callback = null;
    return result;
  }

  async verifyCode(code: string): Promise<AuthProblem | null> {
    if (!this.#parts) return 'failed';
    return this.#signIn(this.#parts.auth.verifyCode(code));
  }

  async #signIn(
    attempt: Effect.Effect<Identity | null, AuthFailed>
  ): Promise<AuthProblem | null> {
    if (
      this.status.kind !== 'signed-out' ||
      this.signOutFailed ||
      this.#session === 'leaving' ||
      this.fencing
    )
      return 'failed';
    this.#invalidate();
    const generation = this.#generation;
    const exit = await Effect.runPromiseExit(
      Effect.result(attempt),
      generation
    );
    if (!this.#current(generation) || Exit.isFailure(exit)) return 'failed';
    const verified = exit.value;
    if (Result.isFailure(verified)) return verified.failure.problem;
    if (verified.success) {
      const began = await this.#begin(
        verified.success,
        generation,
        'interactive'
      );
      if (!began) return 'failed';
    }
    return null;
  }

  async signOut() {
    const parts = this.#parts;
    if (!parts || this.#session === 'leaving') return;
    this.#invalidate();
    this.#callback = null;
    clearAttempt();
    this.#userId = null;
    this.#session = 'leaving';
    this.status = { kind: 'signed-out' };
    this.#notifyAuth();
    const generation = this.#generation;
    const id = crypto.randomUUID();
    const stored = remember(`leaving:${id}`);
    this.#marker = accountMarker();
    for (const hook of this.#signOutHooks) {
      await Promise.resolve(hook()).catch(() => undefined);
    }
    const [signedOut, reset] = await Promise.all([
      resultOf(parts.auth.signOut()),
      resultOf(this.#trips.resetSyncState(null))
    ]);
    if (!this.#current(generation)) return;
    if (
      !stored ||
      Result.isFailure(signedOut) ||
      Result.isFailure(reset) ||
      !remember(`out:${id}`)
    ) {
      this.#session = 'retry';
      return;
    }
    this.#follow(accountMarker());
  }
}
