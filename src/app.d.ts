declare global {
  namespace App {
    interface PageState {
      gearSheet?: true;
    }
  }

  interface ImportMetaEnv {
    readonly PUBLIC_CLERK_PUBLISHABLE_KEY?: string;
    readonly PUBLIC_CONVEX_URL?: string;
  }
}

export {};
