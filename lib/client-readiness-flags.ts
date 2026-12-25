// Build-time presentation flag; never controls authorization or API permissions.
export const clientReadinessFlags = {
  rateDraftUndo: process.env.NEXT_PUBLIC_CLIENT_RATE_DRAFT_UNDO !== "false",
} as const;
