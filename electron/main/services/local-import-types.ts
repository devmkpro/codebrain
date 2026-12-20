import type { LocalImportItem } from "../../../src/types/local-imports";

/** Pastas de um harness, na casa do usuário ou dentro do projeto aberto. */
export interface LocalImportSource {
  id: string;
  label: string;
  skills: string[];
  agents: string[];
  /** Projeto de onde veio; ausente nas pastas do usuário. */
  project?: string;
}

/** Agente importado, pronto para virar um agente da barra lateral. */
export interface ImportedAgent {
  name: string;
  description: string;
  instructions: string;
  /** Arquivo com as instruções completas. */
  file: string;
  cli: string;
  project: string | null;
}

export interface LocalImportRoots {
  sources: LocalImportSource[];
  onAgent?: (agent: ImportedAgent) => void;
  claude: string;
  codex: string;
  codebrain: string;
  home: string;
}

export interface LocalImportCandidate {
  item: LocalImportItem;
  apply: () => Promise<boolean>;
}
