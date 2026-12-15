import { defineConfig } from "vitest/config";
import swc from "unplugin-swc";

// SWC emits TS decorator metadata (design:paramtypes) that Nest DI needs;
// esbuild (Vitest default) does not. See NestJS testing docs.
export default defineConfig({
  plugins: [swc.vite({ module: { type: "es6" } })],
  test: {
    include: ["src/**/*.spec.ts"],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
