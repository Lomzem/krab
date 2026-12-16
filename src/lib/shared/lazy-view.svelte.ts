import { tick } from 'svelte';

export const lazyView = <View>(load: () => Promise<{ default: View }>) => {
  let view = $state.raw<View | null>(null);
  let ready = $state(false);
  let failed = $state(false);
  let loading: Promise<View | null> | null = null;
  return {
    get view() {
      return view;
    },
    get ready() {
      return ready;
    },
    get failed() {
      return failed;
    },
    request: () => {
      failed = false;
      loading ??= load().then(
        async (module) => {
          view = module.default;
          await tick();
          ready = true;
          return module.default;
        },
        () => {
          loading = null;
          failed = true;
          return null;
        }
      );
      return loading;
    }
  };
};
