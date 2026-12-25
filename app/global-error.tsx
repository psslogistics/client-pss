"use client";

import { useEffect, useState } from "react";
import { clientErrorReference } from "@/lib/client-error-diagnostic";
import { ErrorScreen } from "@/components/errors/error-screen";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const [reference, setReference] = useState<string>();
  useEffect(() => {
    const reference = clientErrorReference(error, "global");
    const timer = window.setTimeout(() => setReference(reference), 0);
    return () => window.clearTimeout(timer);
  }, [error]);
  return (
    <html lang="en">
      <body style={{ margin: 0 }}>
        <ErrorScreen statusCode={500} requestId={reference} retry={reset} homeUrl="https://client.psslogistics.in" />
      </body>
    </html>
  );
}
