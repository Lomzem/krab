import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type Plugin } from 'vite';

const ONLINE_ONLY = 'virtual:online-only';
const CLOUD = [
  { name: 'cloud-clerk', test: /node_modules[\\/]@clerk[\\/]/ },
  { name: 'cloud-convex', test: /node_modules[\\/]convex[\\/]/ }
];
const VIEWS =
  /on-water[\\/](?:PastTrips|EndTripSheet|AccountSheet|MapFilterSheet)\.svelte$/;

const chunks = () => {
  const boot = new Set<string>();
  const views = new Set<string>();
  let cloudFiles: string[] = [];

  const plugin: Plugin = {
    name: 'krab-chunks',
    buildEnd() {
      if (this.environment.name !== 'client') return;
      const ids = [...this.getModuleIds()];
      const entry = (id: string) => this.getModuleInfo(id)?.isEntry === true;
      const reach = (starts: string[], into: Set<string>) => {
        const stack = [...starts];
        for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
          const info = this.getModuleInfo(id);
          if (!info || boot.has(id) || into.has(id)) continue;
          into.add(id);
          stack.push(...info.importedIds);
        }
      };
      reach(ids.filter(entry), boot);
      for (const id of ids.filter(entry)) boot.delete(id);
      reach(
        ids.filter((id) => VIEWS.test(id)),
        views
      );
    },
    generateBundle(_, bundle) {
      if (this.environment.name !== 'client') return;
      cloudFiles = Object.values(bundle).flatMap((output) =>
        output.type === 'chunk' &&
        CLOUD.some(({ name }) => name === output.name)
          ? [`/${output.fileName}`]
          : []
      );
    },
    resolveId(id) {
      return id === ONLINE_ONLY ? `\0${ONLINE_ONLY}` : null;
    },
    load(id) {
      return id === `\0${ONLINE_ONLY}`
        ? `export const onlineOnly = ${JSON.stringify(cloudFiles)};`
        : null;
    }
  };

  return {
    plugin,
    groups: [
      ...CLOUD.map((group) => ({ ...group, priority: 3 })),
      { name: 'app', test: (id: string) => boot.has(id), priority: 2 },
      { name: 'views', test: (id: string) => views.has(id), priority: 1 }
    ]
  };
};

const split = chunks();

export default defineConfig({
  envPrefix: ['VITE_', 'PUBLIC_'],
  environments: {
    client: {
      build: {
        rolldownOptions: {
          output: { codeSplitting: { groups: split.groups } }
        }
      }
    }
  },
  plugins: [
    tailwindcss(),
    sveltekit({
      adapter: adapter({ fallback: 'index.html' }),
      preprocess: vitePreprocess()
    }),
    split.plugin
  ]
});
