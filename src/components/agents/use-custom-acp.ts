import React from "react";

/** Current custom ACP registrations, refreshed after changes in Settings. */
export function useCustomAcpAgents(): { id: string; name: string; kind?: "kiro" }[] {
  const [agents, setAgents] = React.useState<{ id: string; name: string; kind?: "kiro" }[]>([]);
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
