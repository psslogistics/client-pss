"use client";

import { useEffect, useState } from "react";
import { getPssErrorDetails, pssApi } from "@/lib/pss-api";
import { clientMasterSearchRows, clientMasterSearchUrl, normalizeClientMasterSearch, type ClientSearchResult } from "@/lib/master-search";

type SearchState = { query: string; records: ClientSearchResult[]; error: string; limited: boolean };
type SearchResponse = { data: Record<string, unknown>[]; pagination?: { has_more?: boolean } };

export function useClientMasterSearch(open: boolean, query: string) {
  const term = normalizeClientMasterSearch(query);
  const [state, setState] = useState<SearchState | null>(null);
  const [retry, setRetry] = useState(0);
  const [input, setInput] = useState({ open, term });
  if (input.open !== open || input.term !== term) {
    setInput({ open, term });
    setState(null);
  }
  useEffect(() => {
    if (!open || term.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void pssApi<SearchResponse>(clientMasterSearchUrl(term), { signal: controller.signal, cache: "no-store" })
        .then((result) => {
          if (controller.signal.aborted) return;
          const records = clientMasterSearchRows(result.data, term);
          setState({ query: term, records, error: "", limited: records.length > 12 || result.pagination?.has_more === true });
        })
        .catch((error) => {
          if (controller.signal.aborted) return;
          setState({ query: term, records: [], error: getPssErrorDetails(error, "Shipment search is unavailable.").message, limited: false });
        });
    }, 300);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [open, term, retry]);
  const current = open && term.length >= 2 && state?.query === term ? state : null;
  return { records: current?.records ?? [], loading: open && term.length >= 2 && !current, error: current?.error ?? "", limited: current?.limited ?? false, retry: () => { setState(null); setRetry(n => n + 1); } };
}
