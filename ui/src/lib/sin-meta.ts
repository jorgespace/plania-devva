// PLA-I88-3 (split from PLA-258): a live project whose PO waits for a goal. The runner holds a PO with no active goal
// (src/runner/hold.ts no_goal); the company's Te toca lists each such project so the owner is asked, not only its
// Panel. Pure: no "@/" imports, a test reads it with node directly.
type Member = { role: string };
type ProjectLike = { slug: string; title: string; paused: boolean; goal: string | null; team: readonly Member[] };

export const sinMeta = <P extends ProjectLike>(projects: readonly P[]): P[] => projects.filter((p) => !p.paused && !p.goal?.trim() && p.team.some((m) => m.role === "product-owner"));
