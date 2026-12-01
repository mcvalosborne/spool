export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { assertStartupEnv } = await import("./lib/env");
    assertStartupEnv();
  }
}
