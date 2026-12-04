"use client";

import { ApiError, dataOrThrow } from "@dop/api-client";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";

/** The hostname this page is on; undefined until the browser has it. */
export function useHostname(): string | undefined {
  const [hostname, setHostname] = useState<string>();
  useEffect(() => setHostname(window.location.hostname), []);
  return hostname;
}

/**
 * The company whose own domain this page is on. `data` is null when the
 * hostname isn't a company's domain, such as the dashboard's own address.
 */
export function useSite() {
  const hostname = useHostname();
  return useQuery({
    queryKey: ["site", hostname],
    enabled: hostname !== undefined,
    queryFn: async ({ signal }) => {
      try {
        return await dataOrThrow(
          api.GET("/v1/sites/{hostname}", {
            params: { path: { hostname: hostname ?? "" } },
            signal,
          }),
        );
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    },
  });
}
