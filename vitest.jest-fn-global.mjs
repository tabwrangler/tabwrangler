import { vi } from "vitest";

globalThis.jest ??= {};
globalThis.jest.fn ??= vi.fn;
