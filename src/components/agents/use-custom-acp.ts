import React from "react";

type CustomAgent = { id: string; name: string; kind?: "kiro" };

/** Current custom ACP registrations, refreshed after changes in Settings. */
export function useCustomAcpAgents(): CustomAgent[] {
  const [agents, setAgents] = React.useState<CustomAgent[]>([]);
  React.useEffect(() => {
    let active = true;
    const load = () => {
      void window.codeBrainApp?.customAcp?.list().then((items) => {
        if (active) setAgents(items);
      }).catch(() => { if (active) setAgents([]); });
    };
    load();
    window.addEventListener("codebrain:custom-acp-updated", load);
    return () => { active = false; window.removeEventListener("codebrain:custom-acp-updated", load); };
  }, []);
  return agents;
}

export function useKiroModelCatalog(agents: CustomAgent[], paneId?: string) {
  const [models, setModels] = React.useState<Record<string, string[] | null | undefined>>({});
  const requests = React.useRef(new Set<string>());

  const load = React.useCallback((id: string) => {
    const api = window.codeBrainApp?.customAcp;
    if (!api?.models || !agents.some((agent) => agent.id === id && agent.kind === "kiro") || models[id]?.length || requests.current.has(id)) return;
    requests.current.add(id);
    setModels((current) => ({ ...current, [id]: null }));
    const fetch = () => api.models(id, paneId).catch(() => []);
    void fetch().then(async (result) => {
      if (result.length) return result;
      await new Promise((resolve) => window.setTimeout(resolve, 1_000));
      return fetch();
    }).then((result) => {
      setModels((current) => ({ ...current, [id]: result }));
    }).finally(() => { requests.current.delete(id); });
  }, [agents, models, paneId]);

  return { models, load };
}

export function useSelectedKiroModels(agents: CustomAgent[], cli: string | null, paneId?: string) {
  const { models, load } = useKiroModelCatalog(agents, paneId);
  const selected = agents.find((agent) => agent.id === cli && agent.kind === "kiro");
  const catalog = selected ? models[selected.id] : undefined;
  React.useEffect(() => {
    if (selected && catalog === undefined) load(selected.id);
  }, [selected, catalog, load]);
  return {
    selected,
    options: selected && catalog ? catalog.map((model) => ({ value: `${selected.id}\u0000${model}`, label: model })) : [],
    loading: Boolean(selected && catalog == null),
    failed: catalog?.length === 0,
    retry: () => { if (selected) load(selected.id); },
  };
}
