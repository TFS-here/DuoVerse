"use client";

import { useQuery } from "@tanstack/react-query";
import { fetchAuthSession } from "@/lib/api/auth";
import { DuoVerseApiError } from "@/lib/api/client";
import { isMockMode } from "@/lib/env";

export const AUTH_SESSION_QUERY_KEY = ["auth-session"] as const;

/**
 * Authoritative server-session query hook (`NEXT_PUBLIC_API_MODE=http`).
 * Disabled in mock mode so M0–M9 preview screens stay completely intact.
 */
export function useAuthSession() {
  return useQuery({
    queryKey: AUTH_SESSION_QUERY_KEY,
    queryFn: ({ signal }) => fetchAuthSession(signal),
    enabled: !isMockMode,
    retry: (count, error) => {
      if (error instanceof DuoVerseApiError && error.details.status === 401) {
        return false;
      }
      return count < 1;
    },
    staleTime: 60_000,
  });
}
