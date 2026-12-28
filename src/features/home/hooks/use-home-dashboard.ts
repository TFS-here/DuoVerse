"use client";

import { useQuery } from "@tanstack/react-query";
import { fetchMockHomeDashboard } from "@/mocks/api/home";
import { useDevMockStore } from "@/stores/use-dev-mock-store";

export function useHomeDashboard() {
  const previewMode = useDevMockStore((s) => s.previewMode);
  const showBanglaSample = useDevMockStore((s) => s.showBanglaSample);

  return useQuery({
    queryKey: ["home-dashboard", previewMode, showBanglaSample],
    queryFn: () =>
      fetchMockHomeDashboard({
        mode: previewMode,
        showBanglaSample,
      }),
    placeholderData: (previous) => previous,
  });
}
