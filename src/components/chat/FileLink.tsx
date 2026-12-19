import React from "react";
import { useT } from "@/i18n";
import { fileLinkName, type FileLink as FileTarget } from "@/lib/file-link";
import { notify } from "../../lib/notify";
import { chatBridge } from "./chat-data";
import "./link-menu.css";

/** Pane da mensagem: é na pasta dele que um caminho relativo é procurado. */
export const MessagePaneContext = React.createContext("");

/** Arquivo ou pasta citado pelo agente. Mostra só o nome; o caminho fica na dica. */
export function FileLink({ target, children }: { target: FileTarget; children: React.ReactNode }) {
  const t = useT();
  const paneId = React.useContext(MessagePaneContext);
  const name = fileLinkName(target.path);
  const open = async () => {
    const result = await Promise.resolve(chatBridge()?.openFileLink?.({ paneId, ...target })).catch(() => undefined);
    if (!result?.ok) notify(t("chat.attachment.missing", { name }), target.path, "error");
  };
  return (
    <span
      className="cb-file-link"
      role="link"
      tabIndex={0}
      title={target.line ? `${target.path}:${target.line}` : target.path}
      onClick={(event) => {
        // Arrastar para selecionar o texto não abre o arquivo.
        if (window.getSelection()?.toString()) return;
        event.stopPropagation();
        void open();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        void open();
      }}
    >
      {children}
    </span>
  );
}
