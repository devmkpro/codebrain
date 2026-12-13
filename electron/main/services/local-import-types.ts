import type { LocalImportItem } from "../../../src/types/local-imports";

export interface LocalImportRoots {
  claude: string;
  codex: string;
  sharedSkills: string;
  codebrain: string;
  home: string;
}

export interface LocalImportCandidate {
  item: LocalImportItem;
  apply: () => Promise<boolean>;
}
