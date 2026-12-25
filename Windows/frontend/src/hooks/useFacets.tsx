import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { apiGet, isAbortError } from '../api';
import type { Facets } from '../types';

interface FacetsContextValue {
  facets: Facets;
  loading: boolean;
  refreshFacets: () => void;
}

const FacetsContext = createContext<FacetsContextValue | null>(null);

interface FacetsProviderProps {
  libraryVersion: number;
  children: React.ReactNode;
}

export const FacetsProvider: React.FC<FacetsProviderProps> = ({ libraryVersion, children }) => {
  const [facets, setFacets] = useState<Facets>({});
  const [loading, setLoading] = useState<boolean>(false);
  const [manualTick, setManualTick] = useState<number>(0);

  const refreshFacets = useCallback(() => {
    setManualTick((n) => n + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    apiGet<Facets>('/api/facets', controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setFacets(data || {});
        }
      })
      .catch((err) => {
        if (!isAbortError(err)) {
          // Keep last known facets if backend is transiently restarting
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [libraryVersion, manualTick]);

  const value = useMemo(
    () => ({ facets, loading, refreshFacets }),
    [facets, loading, refreshFacets]
  );

  return <FacetsContext.Provider value={value}>{children}</FacetsContext.Provider>;
};

export function useFacets(): FacetsContextValue {
  const ctx = useContext(FacetsContext);
  const [localFacets, setLocalFacets] = useState<Facets>({});
  const [localLoading, setLocalLoading] = useState(false);

  const loadLocal = useCallback(() => {
    setLocalLoading(true);
    apiGet<Facets>('/api/facets')
      .then((d) => setLocalFacets(d || {}))
      .catch(() => {})
      .finally(() => setLocalLoading(false));
  }, []);

  useEffect(() => {
    if (!ctx) loadLocal();
  }, [ctx, loadLocal]);

  return ctx ?? { facets: localFacets, loading: localLoading, refreshFacets: loadLocal };
}
