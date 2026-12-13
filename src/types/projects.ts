/** "Abrir projeto" (AUTO.md). Cópia de tipos de electron/main/services/projects/project-detector.ts. */

export interface DetectedProject {
  path: string;
  name: string;
  source: "recent" | "detected";
  git: boolean;
  modifiedAt: number | null;
  /** Recente que não existe mais no disco. */
  exists: boolean;
}

export interface ProjectDetection {
  recent: DetectedProject[];
  detected: DetectedProject[];
  roots: string[];
  truncated: boolean;
}

export interface ProjectsBridge {
  detect: (args?: { refresh?: boolean }) => Promise<ProjectDetection>;
}
