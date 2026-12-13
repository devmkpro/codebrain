import React from "react";
import { useT } from "../../i18n";
import { Dialog } from "../ui/ob";
import { FirstAgentSetup } from "./FirstAgentSetup";
import { useAgentsUi } from "./use-agents";

/** "Novo agente": monte uma vez no shell; abre por useAgentsUi.getState().openNewAgent(). */
export function NewAgentDialog() {
  const t = useT();
  const open = useAgentsUi((state) => state.newAgentOpen);
  const templateId = useAgentsUi((state) => state.newAgentTemplate);
  const close = useAgentsUi((state) => state.closeNewAgent);
  return (
    <Dialog open={open} onClose={close} label={t("agents.setup.titleAdditional")} className="cb-new-agent-dialog" surface="unstyled" closeOnEscape={false}>
      {open && <FirstAgentSetup mode="additional" templateId={templateId} onCancel={close} />}
    </Dialog>
  );
}
