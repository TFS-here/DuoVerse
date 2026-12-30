"use client";

import { useEffect, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MotionConfig } from "framer-motion";
import { TooltipProvider } from "@/components/ui/tooltip";
import { VoiceProvider } from "@/providers/voice-provider";
import { useUiPrefsStore } from "@/stores/use-ui-prefs-store";

interface AppProvidersProps {
  children: ReactNode;
}

export function AppProviders({ children }: AppProvidersProps) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            retry: 1,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

  const reduceMotion = useUiPrefsStore((state) => state.reduceMotion);

  useEffect(() => {
    document.documentElement.dataset.reduceMotion = reduceMotion;
  }, [reduceMotion]);

  const framerReducedMotion =
    reduceMotion === "on" ? "always" : reduceMotion === "off" ? "never" : "user";

  return (
    <QueryClientProvider client={queryClient}>
      <MotionConfig reducedMotion={framerReducedMotion}>
        <TooltipProvider delayDuration={300}>
          <VoiceProvider>{children}</VoiceProvider>
        </TooltipProvider>
      </MotionConfig>
    </QueryClientProvider>
  );
}
