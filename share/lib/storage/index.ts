import { env } from "../env";
import { createLocalStorage } from "./local";
import type { StorageDriver } from "./types";

export * from "./types";

const store = globalThis as unknown as { __spoolStorage?: { kind: string; driver: StorageDriver } };

export async function storage(): Promise<StorageDriver> {
  const kind = env().storageDriver;
  if (store.__spoolStorage?.kind !== kind) {
    const driver = kind === "s3" ? (await import("./s3")).createS3Storage() : createLocalStorage();
    store.__spoolStorage = { kind, driver };
  }
  return store.__spoolStorage.driver;
}
