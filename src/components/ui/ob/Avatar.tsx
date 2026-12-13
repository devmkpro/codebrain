/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */
import React from "react";
import { cx } from "./utils";

/**
 * Avatar do OpenBot (packages/ui/src/user-avatar.tsx), reescrito em React:
 * mostra a imagem quando ela existe e carrega, e as iniciais quando não.
 *
 * A classe de aparência (`ob-avatar`) é do Codebrain, em
 * src/styles/ob-react.css: no OpenBot cada lugar passa a sua
 * (`agent-avatar`, `person-avatar`, …), que vive em CSS de feature fora desta
 * área. A regra de iniciais, sim, é a do original.
 */

export interface AvatarProps extends Omit<React.HTMLAttributes<HTMLSpanElement>, "children"> {
  name?: string | null;
  email?: string | null;
  imageUrl?: string | null;
  size?: "sm" | "md" | "lg";
  /** Avatar decorativo ao lado de um nome já escrito na tela. */
  decorative?: boolean;
}

/** Iniciais como no OpenBot: duas palavras viram duas letras, uma vira as duas primeiras. */
export function avatarInitials({ name, email }: { name?: string | null; email?: string | null }): string {
  const account = name?.trim() || email?.split("@")[0] || "?";
  const parts = account.split(/[._\-\s]+/).filter(Boolean);
  const initials = parts.length > 1 ? `${parts[0]?.[0] ?? ""}${parts[1]?.[0] ?? ""}` : account.slice(0, 2);
  return initials.toUpperCase();
}

export function Avatar({
  name,
  email,
  imageUrl,
  size = "md",
  decorative = false,
  className,
  ...props
}: AvatarProps): React.ReactElement {
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => setFailed(false), [imageUrl]);
  const initials = avatarInitials({ name, email });

  return (
    <span
      {...props}
      className={cx("ob-avatar", className)}
      data-size={size}
      aria-hidden={decorative ? "true" : undefined}
      title={decorative ? undefined : (name ?? email ?? undefined)}
    >
      {imageUrl && !failed ? <img src={imageUrl} alt="" onError={() => setFailed(true)} /> : initials}
    </span>
  );
}
