import { Data, Effect, Result } from 'effect';
import type { Clerk } from '@clerk/clerk-js';

export type AuthProblem =
  | 'email'
  | 'email-required'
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
  startSocial: (provider: Provider) => Effect.Effect<void, AuthFailed>;
  finishSocial: () => Effect.Effect<Identity, AuthFailed>;
  sendCode: (email: string) => Effect.Effect<void, AuthFailed>;
  verifyCode: (code: string) => Effect.Effect<Identity, AuthFailed>;
  signOut: () => Effect.Effect<void, AuthFailed>;
  getToken: () => Effect.Effect<string | null, AuthFailed>;
};

type Client = NonNullable<Clerk['client']>;
type SignIn = Client['signIn'];
type SignUp = Client['signUp'];

const SOCIAL_ATTEMPT = 'krab-social-sign-in';
const clearAttempt = () => {
  sessionStorage.removeItem(SOCIAL_ATTEMPT);
};

export const takeSocialReturn = (providers: readonly Provider[]) => {
  const pending = Result.try(() => {
    const started = sessionStorage.getItem(SOCIAL_ATTEMPT);
    clearAttempt();
    const query = new URLSearchParams(location.search);
    return providers.find(
      (provider) => provider === started && query.get(provider) === 'callback'
    );
  });
  return Result.isSuccess(pending) ? (pending.success ?? null) : null;
};

type Flow =
  | { kind: 'sign-in'; resource: SignIn }
  | { kind: 'sign-up'; resource: SignUp };

type Loaded = {
  clerk: Clerk;
  client: Client;
  codeOf: (cause: unknown) => string | null;
};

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
            const identity = identityOf(loaded.clerk);
            return identity
              ? Effect.succeed(identity)
              : Effect.fail(fail(null));
          }
        );

  const forget = Effect.sync(() => {
    flow = null;
    missingEmail = null;
  });

  const startSocial = (loaded: Loaded, provider: Provider) =>
    call(loaded, async () => {
      sessionStorage.setItem(SOCIAL_ATTEMPT, provider);
      await loaded.client.signIn.authenticateWithRedirect({
        strategy: `oauth_${provider}`,
        redirectUrl: new URL(`/?${provider}=callback`, location.origin).href,
        redirectUrlComplete: new URL('/', location.origin).href
      });
    });

  const complete = (loaded: Loaded, done: Attempted) =>
    done.status === 'complete'
      ? Effect.tap(activate(loaded, done.createdSessionId), forget)
      : Effect.fail(fail(null));

  const finishSocial = (loaded: Loaded) => {
    const { signIn, signUp } = loaded.client;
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

  return {
    restoreSession: () =>
      Effect.map(load, (loaded) => identityOf(loaded.clerk)),
    startSocial: (provider) =>
      Effect.tapError(
        Effect.flatMap(load, (loaded) => startSocial(loaded, provider)),
        () => Effect.ignore(Effect.try(clearAttempt))
      ),
    finishSocial: () => Effect.flatMap(load, finishSocial),
    sendCode: (email) =>
      Effect.flatMap(load, (loaded) =>
        Effect.map(
          (missingEmail ? startSignUp : startSignIn)(loaded, email.trim()),
          (started) => {
            flow = started;
          }
        )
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
      Effect.flatMap(load, (loaded) =>
        call(loaded, () => loaded.clerk.signOut())
      ),
    getToken: () =>
      Effect.flatMap(load, (loaded) =>
        call(
          loaded,
          async () => (await loaded.clerk.session?.getToken()) ?? null
        )
      )
  };
};
