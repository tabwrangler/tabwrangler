import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: [
      {
        find: new RegExp("^[\\s\\S]*?(?:\\.(s?css)$)[\\s\\S]*$"),
        replacement: "identity-obj-proxy",
      },
      { find: "lodash-es", replacement: "lodash" },
    ],
  },
  test: {
    environment: "jsdom",
    globals: true,
    environmentOptions: {
      jsdom: {
        url: "http://localhost/",
      },
    },
    clearMocks: true,
    include: ["**/*.{test,spec}.?(c|m)[jt]s?(x)", "**/__tests__/**/*.[jt]s?(x)"],
    setupFiles: [
      "vitest.jest-globals.mjs",
      "vitest.testing-library-timers.mjs",
      "vitest.jest-fn-global.mjs",
      "jest-webextension-mock",
    ],
    globalSetup: ["vitest.global-setup.mjs"],
  },
});
