import { Data, Effect, Result } from 'effect';
import type { Clerk } from '@clerk/clerk-js';
import { cancelAttempt, startAttempt } from './account';

export type AuthProblem =
  | 'email'
  | 'email-required'
  | 'different-account'
  | 'session-conflict'
  | 'code'
  | 'expired'
  | 'busy'
  | 'offline'
  | 'failed';

export class AuthFailed extends Data.TaggedError('AuthFailed')<{
  readonly problem: AuthProblem;
}> {}

export type Identity = { userId: string; email: string };

export type Provider = 'google' | 'facebook';

export type CloudAuth = {
  restoreSession: () => Effect.Effect<Identity | null, AuthFailed>;
  startSocial: (
    provider: Provider
  ) => Effect.Effect<Identity | null, AuthFailed>;
  finishSocial: (provider: Provider) => Effect.Effect<Identity, AuthFailed>;
  sendCode: (email: string) => Effect.Effect<Identity | null, AuthFailed>;
  verifyCode: (code: string) => Effect.Effect<Identity, AuthFailed>;
  signOut: () => Effect.Effect<void, AuthFailed>;
  getToken: (userId: string) => Effect.Effect<string | null, AuthFailed>;
};

type Client = NonNullable<Clerk['client']>;
type SignIn = Client['signIn'];
type SignUp = Client['signUp'];

type Flow =
  | { kind: 'sign-in'; resource: SignIn }
  | { kind: 'sign-up'; resource: SignUp };

type Loaded = {
  clerk: Clerk;
  client: Client;
  codeOf: (cause: unknown) => string | null;
};

const PROBLEMS: Record<string, AuthProblem> = {
  session_exists: 'session-conflict',
  form_identifier_not_found: 'email',
  form_param_format_invalid: 'email',
  form_code_incorrect: 'code',
  verification_failed: 'code',
  verification_expired: 'expired',
  too_many_requests: 'busy'
};

const problemOf = (code: string | null): AuthProblem => {
  if (code !== null && code in PROBLEMS) return PROBLEMS[code] ?? 'failed';
  return navigator.onLine ? 'failed' : 'offline';
};

const loadClerk = async (publishableKey: string): Promise<Loaded> => {
  const { Clerk, isClerkAPIResponseError } = await import('@clerk/clerk-js');
  const clerk = new Clerk(publishableKey);
  await clerk.load({ polling: false, touchSession: false });
  const client = clerk.client;
  if (!client || clerk.status !== 'ready')
    return Promise.reject(new Error('Clerk unavailable'));
  return {
    clerk,
    client,
    codeOf: (cause) =>
      isClerkAPIResponseError(cause) ? (cause.errors[0]?.code ?? null) : null
  };
};

const identityOf = (clerk: Clerk, sessionId: string): Identity | null => {
  const { session, user } = clerk;
  if (
    clerk.status !== 'ready' ||
    session?.id !== sessionId ||
    session.status !== 'active' ||
    !user ||
    session.user.id !== user.id
  )
    return null;
  return {
    userId: user.id,
    email: user.primaryEmailAddress?.emailAddress ?? ''
  };
};

export const clerkAuth = (publishableKey: string): CloudAuth => {
  let loading: Promise<Result.Result<Loaded, AuthFailed>> | null = null;
  let flow: Flow | null = null;
  let missingEmail: SignUp | null = null;

  const fail = (code: string | null) =>
    new AuthFailed({ problem: problemOf(code) });

  const load = Effect.suspend(() => {
    loading ??= Effect.runPromise(
      Effect.result(
        Effect.tryPromise({
          try: () => loadClerk(publishableKey),
          catch: () => fail(null)
        })
      )
    ).then((loaded) => {
      if (Result.isFailure(loaded)) loading = null;
      return loaded;
    });
    const started = loading;
    return Effect.flatMap(
      Effect.promise(() => started),
      Effect.fromResult
    );
  });

  const call = <A>(loaded: Loaded, run: () => Promise<A>) =>
    Effect.tryPromise({
      try: run,
      catch: (cause) => fail(loaded.codeOf(cause))
    });

  const startSignUp = (loaded: Loaded, email: string) =>
    Effect.flatMap(
      call(loaded, () =>
        missingEmail
          ? missingEmail.update({ emailAddress: email })
          : loaded.client.signUp.create({ emailAddress: email })
      ),
      (signUp) =>
        Effect.map(
          call(loaded, () =>
            signUp.prepareEmailAddressVerification({ strategy: 'email_code' })
          ),
          (resource): Flow => ({ kind: 'sign-up', resource })
        )
    );

  const prepareSignIn = (loaded: Loaded, signIn: SignIn) => {
    const factor = signIn.supportedFirstFactors?.find(
      (item) => item.strategy === 'email_code'
    );
    if (factor?.strategy !== 'email_code') return Effect.fail(fail(null));
    return Effect.map(
      call(loaded, () =>
        signIn.prepareFirstFactor({
          strategy: 'email_code',
          emailAddressId: factor.emailAddressId
        })
      ),
      (resource): Flow => ({ kind: 'sign-in', resource })
    );
  };

  const startSignIn = (loaded: Loaded, email: string) =>
    Effect.tryPromise({
      try: () => loaded.client.signIn.create({ identifier: email }),
      catch: (cause) => loaded.codeOf(cause)
    }).pipe(
      Effect.matchEffect({
        onFailure: (code) =>
          code === 'form_identifier_not_found'
            ? startSignUp(loaded, email)
            : Effect.fail(fail(code)),
        onSuccess: (signIn) => prepareSignIn(loaded, signIn)
      })
    );

  type Attempted = { status: string | null; createdSessionId: string | null };

  const attempt = (
    loaded: Loaded,
    started: Flow,
    code: string
  ): Effect.Effect<Attempted, AuthFailed> =>
    started.kind === 'sign-in'
      ? call(loaded, () =>
          started.resource.attemptFirstFactor({
            strategy: 'email_code',
            code
          })
        )
      : call(loaded, () =>
          started.resource.attemptEmailAddressVerification({ code })
        );

  const activate = (loaded: Loaded, sessionId: string | null) =>
    sessionId === null
      ? Effect.fail(fail(null))
      : Effect.flatMap(
          call(loaded, () => loaded.clerk.setActive({ session: sessionId })),
          () => {
            const identity = identityOf(loaded.clerk, sessionId);
            return identity
              ? Effect.succeed(identity)
              : Effect.fail(fail(null));
          }
        );

  const forget = Effect.sync(() => {
    flow = null;
    missingEmail = null;
  });

  const startSocial = (loaded: Loaded, provider: Provider) => {
    const attempt = startAttempt(provider);
    if (!attempt) return Effect.fail(fail(null));
    return Effect.tapError(
      call(loaded, () =>
        loaded.client.signIn.authenticateWithRedirect({
          strategy: `oauth_${provider}`,
          redirectUrl: attempt.callback,
          redirectUrlComplete: attempt.callback
        })
      ),
      () =>
        Effect.sync(() => {
          cancelAttempt(attempt.marker);
        })
    );
  };

  const complete = (loaded: Loaded, done: Attempted) =>
    done.status === 'complete'
      ? Effect.tap(activate(loaded, done.createdSessionId), forget)
      : Effect.fail(fail(null));

  const finishSocial = (loaded: Loaded, provider: Provider) => {
    const { signIn, signUp } = loaded.client;
    const expected = `oauth_${provider}`;
    if (signIn.status === null && signUp.status === null) {
      const strategy = loaded.client.lastAuthenticationStrategy;
      if (strategy && strategy !== expected) return Effect.fail(fail(null));
      return Effect.flatMap(resolveSession(loaded, false), (identity) =>
        identity ? Effect.succeed(identity) : Effect.fail(fail(null))
      );
    }
    if (signIn.firstFactorVerification.strategy !== expected)
      return Effect.fail(fail(null));
    if (signIn.firstFactorVerification.status !== 'transferable') {
      return complete(loaded, signIn);
    }
    return Effect.flatMap(
      call(loaded, () => signUp.create({ transfer: true })),
      (created) => {
        if (
          created.status === 'missing_requirements' &&
          (created.missingFields.includes('email_address') ||
            created.unverifiedFields.includes('email_address'))
        ) {
          missingEmail = created;
          return Effect.fail(new AuthFailed({ problem: 'email-required' }));
        }
        return complete(loaded, created);
      }
    );
  };

  const resolveSession = (loaded: Loaded, reload: boolean) =>
    Effect.gen(function* () {
      const client = reload
        ? yield* call(loaded, () => loaded.client.reload())
        : loaded.client;
      if (loaded.clerk.status !== 'ready')
        return yield* Effect.fail(fail(null));
      const active = client.sessions.filter(
        (session) => session.status === 'active'
      );
      if (!active.length) return null;
      const selected =
        active.length === 1
          ? active[0]
          : active.find((session) => session.id === client.lastActiveSessionId);
      if (!selected) return yield* Effect.fail(fail('session_exists'));
      const identity = identityOf(loaded.clerk, selected.id);
      return identity ?? (yield* activate(loaded, selected.id));
    });

  const restoreSession = () => {
    const cached = loading !== null;
    return Effect.flatMap(load, (loaded) => resolveSession(loaded, cached));
  };

  const revoke = async (loaded: Loaded) => {
    if (loaded.client.sessions.length)
      await loaded.clerk.signOut(() => undefined);
    else await loaded.client.removeSessions();
    const client = await loaded.client.reload();
    if (client.signedInSessions.length)
      return Promise.reject(new Error('Sign-out incomplete'));
  };

  const start = (
    run: (loaded: Loaded) => Effect.Effect<void, AuthFailed>,
    email?: string
  ) => {
    const cached = loading !== null;
    return Effect.gen(function* () {
      const loaded = yield* load;
      let active = yield* resolveSession(loaded, cached);
      if (!active) {
        const sent = yield* Effect.result(run(loaded));
        if (Result.isSuccess(sent)) return null;
        if (sent.failure.problem !== 'session-conflict')
          return yield* Effect.fail(sent.failure);
        const recovered = yield* Effect.result(resolveSession(loaded, true));
        if (Result.isFailure(recovered) || !recovered.success)
          return yield* Effect.fail(sent.failure);
        active = recovered.success;
      }
      if (
        email !== undefined &&
        (!active.email ||
          active.email.toLowerCase() !== email.trim().toLowerCase())
      )
        return yield* Effect.fail(
          new AuthFailed({ problem: 'different-account' })
        );
      return active;
    });
  };

  return {
    restoreSession,
    startSocial: (provider) => start((loaded) => startSocial(loaded, provider)),
    finishSocial: (provider) =>
      Effect.flatMap(load, (loaded) => finishSocial(loaded, provider)),
    sendCode: (email) =>
      start(
        (loaded) =>
          Effect.map(
            (missingEmail ? startSignUp : startSignIn)(loaded, email.trim()),
            (started) => {
              flow = started;
            }
          ),
        email
      ),
    verifyCode: (code) =>
      Effect.flatMap(load, (loaded) => {
        const started = flow;
        if (!started) return Effect.fail(fail('verification_expired'));
        return Effect.flatMap(attempt(loaded, started, code.trim()), (done) =>
          complete(loaded, done)
        );
      }),
    signOut: () =>
      Effect.andThen(
        forget,
        Effect.flatMap(load, (loaded) => call(loaded, () => revoke(loaded)))
      ),
    getToken: (userId) =>
      Effect.flatMap(load, (loaded) =>
        call(loaded, async () => {
          const session = loaded.clerk.session;
          if (session?.status !== 'active' || session.user.id !== userId)
            return null;
          return session.getToken();
        })
      )
  };
};
