//purity:shell
import { build } from "esbuild";
import { copyFile, mkdir } from "node:fs/promises";

await build({
  entryPoints: ["src/index.ts", "src/migrate.ts"],
  outdir: "dist",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  sourcemap: "linked",
  legalComments: "none",
  logLevel: "warning",
  banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
});

await mkdir("dist/fonts", { recursive: true });
await Promise.all(
  [
    ["@fontsource-variable/figtree", "figtree-latin-wght-normal.woff2"],
    ["@fontsource-variable/figtree", "figtree-latin-ext-wght-normal.woff2"],
    ["@fontsource/jetbrains-mono", "jetbrains-mono-latin-500-normal.woff2"],
  ].map(([pkg, file]) => copyFile(`node_modules/${pkg}/files/${file}`, `dist/fonts/${file}`)),
);
