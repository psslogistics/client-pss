export type RateCheckBoxGroup = { id: number; quantity: string; length: string; width: string; height: string };
export const maxRateCheckBoxGroups = 20;
export const blankRateCheckBoxGroup = (id: number): RateCheckBoxGroup => ({ id, quantity: "", length: "", width: "", height: "" });

type Dimension = { quantity: number; length: number; width: number; height: number };
export function rateCheckPackages(groups: RateCheckBoxGroup[]): { dimensions: Dimension[]; legacyVolumeKg: number; error?: never } | { error: string } {
  const dimensions: Dimension[] = [];
  let volumeCm3 = 0;
  if (groups.length > maxRateCheckBoxGroups) return { error: `The rate check accepts up to ${maxRateCheckBoxGroups} box sizes.` };
  for (const [index, group] of groups.entries()) {
    const fields = [group.quantity, group.length, group.width, group.height];
    if (fields.every((value) => !value.trim())) continue;
    const [quantity, length, width, height] = fields.map(Number);
    if (!Number.isSafeInteger(quantity) || quantity < 1 || ![length, width, height].every((value) => Number.isFinite(value) && value > 0)) {
      return { error: `Box group ${index + 1}: enter a whole box count and all three dimensions greater than 0 cm, or leave the group blank.` };
    }
    volumeCm3 += quantity * length * width * height;
    if (!Number.isFinite(volumeCm3)) return { error: `Box group ${index + 1}: enter smaller dimensions or a smaller box count.` };
    dimensions.push({ quantity, length, width, height });
  }
  // Preserve the legacy estimate for configurations without a divisor.
  // The Worker receives every group and applies each assigned courier's divisor.
  return { dimensions, legacyVolumeKg: volumeCm3 / 5000 };
}
