"use client";

import { useEffect, useState } from "react";

type LayerResult<T> =
  | { url: string; status: "loaded"; data: T }
  | { url: string; status: "unavailable" }
  | { url: string; status: "error" };

/**
 * Fetches one per-tract data layer (demographics, Opportunity Zone status,
 * rail access, etc.) from its API route. Every layer's panel section uses
 * this the same way: `useTractLayer<Shape>(url)`.
 */
export function useTractLayer<T>(url: string | null) {
  const [result, setResult] = useState<LayerResult<T> | null>(null);

  useEffect(() => {
    if (!url) return;

    let cancelled = false;

    fetch(url)
      .then(async (res) => {
        if (cancelled) return;
        if (res.status === 404) {
          setResult({ url, status: "unavailable" });
          return;
        }
        if (!res.ok) {
          setResult({ url, status: "error" });
          return;
        }
        const data = (await res.json()) as T;
        setResult({ url, status: "loaded", data });
      })
      .catch(() => {
        if (!cancelled) setResult({ url, status: "error" });
      });

    return () => {
      cancelled = true;
    };
  }, [url]);

  const current = url && result?.url === url ? result : null;
  const isLoading = url !== null && current === null;

  return { result: current, isLoading };
}
