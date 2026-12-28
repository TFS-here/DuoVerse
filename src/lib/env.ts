/**
 * Typed environment configuration.
 * Never expose secrets here; only public runtime switches are read.
 */

export type ApiMode = "mock" | "http";

export const env = {
  apiMode: (process.env.NEXT_PUBLIC_API_MODE === "http" ? "http" : "mock") as ApiMode,
  enableDevControls:
    process.env.NODE_ENV === "development" &&
    process.env.NEXT_PUBLIC_ENABLE_DEV_CONTROLS !== "false",
  apiBaseUrl: process.env.NEXT_PUBLIC_API_BASE_URL ?? "",
  socketUrl: process.env.NEXT_PUBLIC_SOCKET_URL ?? "",
  livekitUrl: process.env.NEXT_PUBLIC_LIVEKIT_URL ?? "",
} as const;

export const isMockMode = env.apiMode === "mock";
