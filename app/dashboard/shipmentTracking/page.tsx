"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import DelhiveryTrackingPane from "@/components/block/delhiveryTrackingPane";
import { SkeletonSplitPane } from "@/components/ui/skeleton";

function TrackingRoute() {
  const id = useSearchParams().get("id") ?? "";
  // Search and deep links can change query params without leaving this page.
  // Remount only when the exact shipment changes so old detail and documents
  // cannot appear beneath a newly selected reference.
  return <div className="flex w-full min-w-0"><DelhiveryTrackingPane key={id} initialShipmentId={id} /></div>;
}

export default function ShipmentTrackingPage() {
  return <Suspense fallback={<div role="status" aria-label="Loading tracking workspace"><SkeletonSplitPane /></div>}><TrackingRoute /></Suspense>;
}
