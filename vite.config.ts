import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import adapter from '@sveltejs/adapter-static';
import type { Adapter } from '@sveltejs/kit';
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
  /on-water[\\/](?:GearList|PastTrips|EndTripSheet|AccountSheet|MapFilterSheet|CrewSheet|JoinTripSheet)\.svelte$/;
const SHARED_SESSION =
  /(?:trip[\\/]shared-(?:reducer|store|types|runtime)\.ts|cloud-sync[\\/](?:shared-controller\.svelte|shared-transport|live-convex)\.ts|on-water[\\/]shared-actions\.ts)$/;

const chunks = () => {
  const boot = new Set<string>();
  const views = new Set<string>();
  const shared = new Set<string>();
  let cloudFiles: string[] = [];
  let viewsFile: string | undefined;

  const plugin: Plugin = {
    name: 'krab-chunks',
    buildEnd() {
      if (this.environment.name !== 'client') return;
      const ids = [...this.getModuleIds()];
      const entry = (id: string) => this.getModuleInfo(id)?.isEntry === true;
      const reach = (
        starts: string[],
        into: Set<string>,
        skip: (id: string) => boolean
      ) => {
        const stack = [...starts];
        for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
          const info = this.getModuleInfo(id);
          if (!info || skip(id) || into.has(id)) continue;
          into.add(id);
          stack.push(...info.importedIds);
        }
      };
      reach(ids.filter(entry), boot, (id) => SHARED_SESSION.test(id));
      for (const id of ids.filter(entry)) boot.delete(id);
      reach(
        ids.filter((id) => VIEWS.test(id)),
        views,
        (id) => boot.has(id) || SHARED_SESSION.test(id)
      );
      reach(
        ids.filter((id) => SHARED_SESSION.test(id)),
        shared,
        (id) => boot.has(id) || views.has(id)
      );
    },
    generateBundle(_, bundle) {
      if (this.environment.name !== 'client') return;
      viewsFile = Object.values(bundle).find(
        (output) => output.type === 'chunk' && output.name === 'views'
      )?.fileName;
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
    resolveDependencies: (file: string, deps: string[]) =>
      file === viewsFile ? deps.filter((dep) => dep !== file) : deps,
    groups: [
      ...CLOUD.map((group) => ({ ...group, priority: 3 })),
      { name: 'app', test: (id: string) => boot.has(id), priority: 2 },
      { name: 'views', test: (id: string) => views.has(id), priority: 1 },
      {
        name: 'shared-session',
        test: (id: string) => shared.has(id),
        priority: 1
      }
    ]
  };
};

const split = chunks();

const SHELL = 'build/index.html';

const preloadPage = (base: Adapter): Adapter => ({
  ...base,
  adapt: async (builder) => {
    await base.adapt(builder);
    const manifest = JSON.parse(
      readFileSync(
        join(builder.getClientDirectory(), '.vite', 'manifest.json'),
        'utf8'
      )
    ) as Record<string, { file: string; name?: string; assets?: string[] }>;
    const chunks = Object.values(manifest);
    const page = chunks.find(({ name }) => name === 'nodes/2');
    if (!page) return;
    const fonts = (chunks.find(({ name }) => name === 'app')?.assets ?? [])
      .filter((asset) => /\/inter-[^/]*\.woff2$/.test(asset))
      .map(
        (asset) =>
          `<link href="/${asset}" rel="preload" as="font" type="font/woff2" crossorigin>\n  `
      );
    const shell = readFileSync(SHELL, 'utf8');
    writeFileSync(
      SHELL,
      shell.replace(
        '</head>',
        `${fonts.join('')}<link href="/${page.file}" rel="modulepreload">\n  </head>`
      )
    );
  }
});

export default defineConfig({
  envPrefix: ['VITE_', 'PUBLIC_'],
  environments: {
    client: {
      build: {
        modulePreload: { resolveDependencies: split.resolveDependencies },
        rolldownOptions: {
          output: { codeSplitting: { groups: split.groups } }
        }
      }
    }
  },
  plugins: [
    tailwindcss(),
    sveltekit({
      serviceWorker: { register: false },
      adapter: preloadPage(adapter({ fallback: 'index.html' })),
      preprocess: vitePreprocess()
    }),
    split.plugin
  ]
});
