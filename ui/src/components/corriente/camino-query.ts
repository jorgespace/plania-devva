// PLA-I68-2: Camino's read, shared by the door and the bar's count. While discovery runs in the background the read
// says checking: true, and the query looks again every 3 s until it is done.
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { meaningsAsking } from "@/lib/camino-flujos";

export const caminoKey = (slug: string) => ["camino", slug] as const;

export const useCamino = (slug: string) =>
  useQuery({
    queryKey: caminoKey(slug),
    queryFn: () => api.camino(slug),
    staleTime: 60_000,
    // PLA-I89-5: and every 20 s while an agent writes a workflow's step meanings.
    refetchInterval: (q) => (q.state.data?.checking ? 3_000 : meaningsAsking(q.state.data, new Date()) ? 20_000 : false),
  });
