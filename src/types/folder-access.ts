/**
 * Tipos do acesso a pastas por agente (contrato C5 em contracts.md).
 *
 * Cópia só de tipos de electron/main/services/spawn/folder-access.ts, para o
 * renderer não importar código do processo principal. Mude os dois juntos.
 */

export type FolderAccessMode = "workspace" | "workspace-plus" | "full";

export interface FolderGrant {
  /** Caminho absoluto. */
  path: string;
  access: "read" | "write";
}

export interface FolderAccessPolicy {
  mode: FolderAccessMode;
  /** Usado só em "workspace-plus". */
  folders: FolderGrant[];
}

/**
 * enforced: o CLI ou o sistema recusa o acesso fora das pastas.
 * partial: as ferramentas de arquivo respeitam; o terminal do agente não.
 * none: o CLI não tem mecanismo; a regra vira só instrução.
 */
export type FolderAccessLevel = "enforced" | "partial" | "none";

export interface FolderAccessSupport {
  level: FolderAccessLevel;
  /** O CLI distingue pasta só-leitura de leitura e escrita. */
  readOnlyFolders: boolean;
  /** Texto pt-BR de reserva; use t(noteKey). */
  note: string;
  noteKey: string;
}

export const FULL_FOLDER_ACCESS: FolderAccessPolicy = { mode: "full", folders: [] };
