import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: [{ find: /^.*\.(s?css)$/, replacement: "identity-obj-proxy" }],
  },
  test: {
    clearMocks: true,
    environment: "jsdom",
    environmentOptions: {
      jsdom: {
        url: "http://localhost/",
      },
    },
    exclude: [...configDefaults.exclude, ".claude/**"],
    globals: true,
    globalSetup: ["vitest.global-setup.mjs"],
    include: ["**/*.{test,spec}.?(c|m)[jt]s?(x)", "**/__tests__/**/*.[jt]s?(x)"],
    setupFiles: ["vitest.jest-globals.mjs", "jest-webextension-mock"],
  },
});
