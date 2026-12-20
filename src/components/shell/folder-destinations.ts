import type { TeamLayout, TeamSection } from "../../types/teams";

export type Destination = { id: string | null; label: string };

/** Pastas que podem receber `movingId` (ou uma pasta nova) sem passar de três níveis nem criar ciclo. */
export function folderDestinations(layout: TeamLayout, movingId?: string): Destination[] {
  const children = new Map<string | null, TeamSection[]>();
  for (const item of layout.sections) {
    const siblings = children.get(item.parentId) ?? [];
    siblings.push(item);
    children.set(item.parentId, siblings);
  }
  const height = (id: string): number => {
    let levels = 1;
    for (const child of children.get(id) ?? []) levels = Math.max(levels, 1 + height(child.id));
    return levels;
  };
  const maxParentDepth = 3 - (movingId ? height(movingId) : 1);
  const destinations: Destination[] = [];
  const visit = (id: string | null, path: string[]) => {
    destinations.push({ id, label: path.join(" › ") });
    if (path.length >= maxParentDepth) return;
    for (const child of children.get(id) ?? []) {
      if (child.id !== movingId) visit(child.id, [...path, child.name]);
    }
  };
  visit(null, []);
  return destinations;
}
