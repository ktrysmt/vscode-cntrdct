// Bundles the extension (and, with --test, the headless E2E test) into single
// CommonJS files via the esbuild JS API. `vscode` is provided by the host at
// runtime, so it is marked external for the extension build.
const esbuild = require("esbuild");

const production = process.argv.includes("--production");
const watch = process.argv.includes("--watch");
const test = process.argv.includes("--test");

async function buildTest() {
  await esbuild.build({
    entryPoints: ["test/e2e.test.ts"],
    bundle: true,
    format: "cjs",
    platform: "node",
    target: "node18",
    outfile: "out/e2e.test.cjs",
    sourcemap: false,
    logLevel: "info",
  });
}

async function buildExtension() {
  const ctx = await esbuild.context({
    entryPoints: ["src/extension.ts"],
    bundle: true,
    format: "cjs",
    minify: production,
    sourcemap: !production,
    sourcesContent: false,
    platform: "node",
    target: "node18",
    outfile: "dist/extension.js",
    external: ["vscode"],
    logLevel: "info",
  });

  if (watch) {
    await ctx.watch();
  } else {
    await ctx.rebuild();
    await ctx.dispose();
  }
}

async function main() {
  if (test) {
    await buildTest();
  } else {
    await buildExtension();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
