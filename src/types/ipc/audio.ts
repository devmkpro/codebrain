export interface AudioConfig {
  provider: "local";
  localBinaryPath: string;
  localModelPath: string;
  localInstallDir: string;
  language: string;
  prompt: string;
  outputMode: string;
  chunkMs: number;
  captureMode: string;
  interactionMode: string;
  targetWpm: number;
  localReady: boolean;
  BrainVoiceAccess: { allowed: boolean; reason: string };
  clockVoiceAccess: { allowed: boolean; reason: string };
}

export interface TranscribeResult {
  ok: boolean;
  text?: string;
  error?: string;
}
