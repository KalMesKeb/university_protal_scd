// Each frontend builds on its own into its own dist/. Run with a name to build only that one.
import { cp, mkdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
const at = (p) => root + p;
const copy = (name, files) => Promise.all(files.map((f) => cp(at(`frontend/${name}/src/${f}`), at(`frontend/${name}/dist/${f}`))));
const bundle = (name, entry, extra = {}) => build({
  entryPoints: [at(`frontend/${name}/src/${entry}`)], outfile: at(`frontend/${name}/dist/main.js`),
  bundle: true, format: 'esm', target: 'es2022', minify: true, legalComments: 'linked', logLevel: 'warning', ...extra,
});
const targets = {
  shell: async () => { await bundle('shell', 'main.js'); await copy('shell', ['index.html', 'shell.css', 'manifest.json']); },
  'design-system': () => copy('design-system', ['styles.css', 'elements.js']),
  'courses-mfe': () => bundle('courses-mfe', 'main.tsx', { jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' } }),
  'grades-mfe': () => bundle('grades-mfe', 'main.js', { define: {
    'process.env.NODE_ENV': '"production"', __VUE_OPTIONS_API__: 'false', __VUE_PROD_DEVTOOLS__: 'false', __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false' } }),
  'payments-mfe': () => bundle('payments-mfe', 'main.js'),
};
const wanted = process.argv[2] ? [process.argv[2]] : Object.keys(targets);
for (const name of wanted) {
  if (!targets[name]) throw new Error(`Unknown frontend: ${name}`);
  await rm(at(`frontend/${name}/dist`), { recursive: true, force: true });
  await mkdir(at(`frontend/${name}/dist`), { recursive: true });
  await targets[name]();
  console.log(`built ${name}`);
}
