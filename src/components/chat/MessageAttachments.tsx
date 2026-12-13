/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { ChevronLeft, ChevronRight, ExternalLink, FileText, FolderOpen, Image as ImageIcon, X } from "lucide-react";
import { useFormat, useT } from "@/i18n";
import { notify } from "../../lib/notify";
import type { ChatAttachment } from "../../types/chat";
import { Dialog } from "../ui/ob/Dialog";
import { chatBridge } from "./chat-data";

const PREVIEW_CACHE_LIMIT = 40;
const previews = new Map<string, Promise<string | null>>();

/** Imagem de um anexo, lida pelo processo principal (só arquivos desta conversa). */
function loadPreview(paneId: string, path: string): Promise<string | null> {
  const key = `${paneId}\n${path}`;
  const known = previews.get(key);
  if (known) return known;
  const loading = Promise.resolve(chatBridge()?.attachmentPreview?.({ paneId, path }))
    .then((result) => (result?.ok && result.dataUrl ? result.dataUrl : null))
    .catch(() => null);
  previews.set(key, loading);
  // Uma falha não fica guardada: o arquivo pode ter voltado.
  void loading.then((url) => { if (!url) previews.delete(key); });
  if (previews.size > PREVIEW_CACHE_LIMIT) previews.delete(previews.keys().next().value as string);
  return loading;
}

function usePreview(paneId: string, attachment: ChatAttachment | undefined): string | null | undefined {
  const path = attachment?.kind === "image" ? attachment.path : undefined;
  const [state, setState] = React.useState<{ path?: string; url: string | null }>({ url: null });
  React.useEffect(() => {
    if (!path) return;
    let cancelled = false;
    void loadPreview(paneId, path).then((url) => { if (!cancelled) setState({ path, url }); });
    return () => { cancelled = true; };
  }, [paneId, path]);
  return path && state.path === path ? state.url : undefined;
}

function useAttachmentAction(paneId: string) {
  const t = useT();
  return async (attachment: ChatAttachment, action: "open" | "reveal") => {
    if (!attachment.path) return;
    const result = await Promise.resolve(chatBridge()?.attachmentAction?.({ paneId, path: attachment.path, action })).catch(() => undefined);
    if (!result?.ok) notify(t("chat.attachment.missing", { name: attachment.name }), undefined, "error");
  };
}

function AttachmentCard({ paneId, attachment, onPreview }: { paneId: string; attachment: ChatAttachment; onPreview?: () => void }) {
  const t = useT();
  const act = useAttachmentAction(paneId);
  const preview = usePreview(paneId, attachment);
  const extension = /\.([A-Za-z0-9]{1,8})$/.exec(attachment.name)?.[1]?.toUpperCase();
  const image = attachment.kind === "image";
  return (
    <li className="message-attachment cb-attachment-card">
      <button
        type="button"
        className="ui-button ui-button-variant-ghost attachment-preview-button"
        disabled={!attachment.path}
        title={attachment.path ?? attachment.name}
        aria-label={t(image ? "chat.attachment.preview" : "chat.attachment.open", { name: attachment.name })}
        onClick={() => (image && preview && onPreview ? onPreview() : void act(attachment, "open"))}
      >
        <span className={`attachment-file-visual${preview ? " attachment-file-image" : ""}`} aria-hidden>
          {preview ? <img src={preview} alt="" /> : image ? <ImageIcon /> : <FileText />}
        </span>
        <span className="attachment-file-copy">
          <strong>{attachment.name}</strong>
          <small>{extension ?? t(image ? "chat.attachment.image" : "chat.attachment.file")}</small>
        </span>
      </button>
      {attachment.path && (
        <>
          <button type="button" className="ui-button ui-button-variant-ghost attachment-open-button" aria-label={t("chat.attachment.open", { name: attachment.name })} title={t("chat.attachment.open", { name: attachment.name })} onClick={() => void act(attachment, "open")}>
            <ExternalLink aria-hidden />
          </button>
          <button type="button" className="ui-button ui-button-variant-ghost attachment-open-button" aria-label={t("chat.attachment.reveal", { name: attachment.name })} title={t("chat.attachment.reveal", { name: attachment.name })} onClick={() => void act(attachment, "reveal")}>
            <FolderOpen aria-hidden />
          </button>
        </>
      )}
    </li>
  );
}

/** Imagem em tela cheia, com as outras da mesma mensagem nas setas. */
function ImageLightbox({ paneId, images, index, onIndex, onClose }: { paneId: string; images: ChatAttachment[]; index: number; onIndex: (index: number) => void; onClose: () => void }) {
  const t = useT();
  const format = useFormat();
  const act = useAttachmentAction(paneId);
  const image = images[index];
  const url = usePreview(paneId, image);
  const step = (delta: number) => onIndex((index + delta + images.length) % images.length);
  return (
    <Dialog
      open
      onClose={onClose}
      label={image.name}
      surface="unstyled"
      className="image-lightbox"
      overlayClassName="image-lightbox-backdrop"
      contentProps={{ onKeyDown: (event) => {
        if (images.length < 2) return;
        if (event.key === "ArrowLeft") step(-1);
        else if (event.key === "ArrowRight") step(1);
      } }}
    >
      <header className="image-lightbox-toolbar image-lightbox-chrome">
        <div className="image-lightbox-actions">
          <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-icon image-lightbox-action" aria-label={t("chat.attachment.open", { name: image.name })} title={t("chat.attachment.open", { name: image.name })} onClick={() => void act(image, "open")}><ExternalLink aria-hidden /></button>
          <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-icon image-lightbox-action" aria-label={t("common.close")} title={t("common.close")} onClick={onClose}><X aria-hidden /></button>
        </div>
      </header>
      <div className="image-lightbox-stage" onClick={(event) => { if (!(event.target as Element).closest("img, button")) onClose(); }}>
        <div className="image-lightbox-slide" style={{ "--image-lightbox-slide": 0 } as React.CSSProperties}>
          {url ? <img className="image-lightbox-image" src={url} alt={image.name} /> : url === null ? <p className="image-lightbox-error" role="alert">{t("chat.attachment.missing", { name: image.name })}</p> : null}
        </div>
        {images.length > 1 && (
          <>
            <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-icon-lg image-lightbox-step image-lightbox-step-previous" aria-label={t("chat.attachment.previous")} onClick={() => step(-1)}><ChevronLeft aria-hidden /></button>
            <button type="button" className="ui-button ui-button-variant-ghost ui-button-size-icon-lg image-lightbox-step image-lightbox-step-next" aria-label={t("chat.attachment.next")} onClick={() => step(1)}><ChevronRight aria-hidden /></button>
          </>
        )}
      </div>
      <footer className="image-lightbox-footer image-lightbox-chrome">
        <span className="image-lightbox-caption">
          <span className="image-lightbox-name">{image.name}</span>
          {images.length > 1 && <span className="image-lightbox-position">{format.number(index + 1)}/{format.number(images.length)}</span>}
        </span>
      </footer>
    </Dialog>
  );
}

/** Anexos de uma mensagem ou da conversa inteira (painel Arquivos). */
export function MessageAttachments({ paneId, attachments, className }: { paneId: string; attachments: ChatAttachment[]; className?: string }) {
  const [viewing, setViewing] = React.useState<number | null>(null);
  const images = attachments.filter((attachment) => attachment.kind === "image" && attachment.path);
  return (
    <>
      <ul className={className ?? "message-attachments cb-attachment-list"}>
        {attachments.map((attachment, index) => {
          const at = images.indexOf(attachment);
          return <AttachmentCard key={`${attachment.path ?? attachment.name}-${index}`} paneId={paneId} attachment={attachment} onPreview={at >= 0 ? () => setViewing(at) : undefined} />;
        })}
      </ul>
      {viewing !== null && images[viewing] && <ImageLightbox paneId={paneId} images={images} index={viewing} onIndex={setViewing} onClose={() => setViewing(null)} />}
    </>
  );
}
