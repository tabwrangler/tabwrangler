import { vi } from "vitest";

globalThis.jest ??= {};
globalThis.jest.fn ??= (implementation) =>
  implementation === undefined ? vi.fn() : vi.fn().mockImplementation(implementation);
