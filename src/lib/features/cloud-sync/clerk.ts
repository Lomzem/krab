import { Data, Effect, Result } from 'effect';
import type { Clerk } from '@clerk/clerk-js';

export type AuthProblem =
  | 'email'
  | 'code'
  | 'expired'
  | 'busy'
  | 'offline'
  | 'failed';

export class AuthFailed extends Data.TaggedError('AuthFailed')<{
  readonly problem: AuthProblem;
}> {}

export type Identity = { userId: string; email: string };

export type CloudAuth = {
  restoreSession: () => Effect.Effect<Identity | null, AuthFailed>;
  sendCode: (email: string) => Effect.Effect<void, AuthFailed>;
  verifyCode: (code: string) => Effect.Effect<Identity, AuthFailed>;
  signOut: () => Effect.Effect<void, AuthFailed>;
  getToken: () => Effect.Effect<string | null, AuthFailed>;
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

const CONVEX_TEMPLATE = 'convex';

const PROBLEMS: Record<string, AuthProblem> = {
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
  if (!client) return Promise.reject(new Error('Clerk has no client'));
  return {
    clerk,
    client,
    codeOf: (cause) =>
      isClerkAPIResponseError(cause) ? (cause.errors[0]?.code ?? null) : null
  };
};

const identityOf = (clerk: Clerk): Identity | null => {
  const user = clerk.user;
  if (!user) return null;
  return {
    userId: user.id,
    email: user.primaryEmailAddress?.emailAddress ?? ''
  };
};

export const clerkAuth = (publishableKey: string): CloudAuth => {
  let loading: Promise<Result.Result<Loaded, AuthFailed>> | null = null;
  let flow: Flow | null = null;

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
      call(loaded, () => loaded.client.signUp.create({ emailAddress: email })),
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
            const identity = identityOf(loaded.clerk);
            return identity
              ? Effect.succeed(identity)
              : Effect.fail(fail(null));
          }
        );

  const forget = Effect.sync(() => {
    flow = null;
  });

  return {
    restoreSession: () =>
      Effect.map(load, (loaded) => identityOf(loaded.clerk)),
    sendCode: (email) =>
      Effect.flatMap(load, (loaded) =>
        Effect.map(startSignIn(loaded, email.trim()), (started) => {
          flow = started;
        })
      ),
    verifyCode: (code) =>
      Effect.flatMap(load, (loaded) => {
        const started = flow;
        if (!started) return Effect.fail(fail('verification_expired'));
        return Effect.flatMap(attempt(loaded, started, code.trim()), (done) =>
          done.status === 'complete'
            ? Effect.tap(activate(loaded, done.createdSessionId), forget)
            : Effect.fail(fail(null))
        );
      }),
    signOut: () =>
      Effect.flatMap(load, (loaded) =>
        call(loaded, () => loaded.clerk.signOut())
      ),
    getToken: () =>
      Effect.flatMap(load, (loaded) =>
        call(
          loaded,
          async () =>
            (await loaded.clerk.session?.getToken({
              template: CONVEX_TEMPLATE
            })) ?? null
        )
      )
  };
};
