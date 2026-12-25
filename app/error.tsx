"use client";

import { useEffect, useState } from "react";
import { clientErrorReference } from "@/lib/client-error-diagnostic";
import { ErrorScreen } from "@/components/errors/error-screen";

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const [reference, setReference] = useState<string>();
  useEffect(() => {
    const reference = clientErrorReference(error, "route");
    const timer = window.setTimeout(() => setReference(reference), 0);
    return () => window.clearTimeout(timer);
  }, [error]);

  return <ErrorScreen statusCode={500} requestId={reference} retry={reset} homeUrl="https://client.psslogistics.in" />;
}

