import React from "react";
import { RefreshCw, Save } from "lucide-react";
import { useT } from "../../i18n";
import { Select } from "../ui/ob";
import { normalizedVoiceMode, outputModeForInteractionMode } from "../../stores/tasks-store";
function Divider() { return null; }
export function VoiceSettings() {
  const t = useT();
  const [audioConfig, setAudioConfig] = React.useState<any>(null);
  const [audioBusy, setAudioBusy] = React.useState(false);
  const [audioMsg, setAudioMsg] = React.useState<string | null>(null);
  React.useEffect(() => { void window.codeBrainApp.audio.getConfig().then(setAudioConfig).catch(() => setAudioMsg(t("settings.saveFailed"))); }, []);
  return (
            <div className="space-y-3">
              <div>
                <p className="cb-settings-label">{t('settings.voice.provider')}</p>
                <p className="cb-settings-note">{t('settings.voice.localAutomatic')}</p>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <p className="cb-settings-label block mb-1">{t('settings.voice.language')}</p>
                  <Select className="w-full" aria-label={t('settings.voice.language')} value={audioConfig?.language ?? ''} onChange={(v) => setAudioConfig((c: any) => ({ ...c, language: v }))} options={[
                    { value: '', label: t('settings.voice.languageAuto'), textValue: t('settings.voice.languageAuto') },
                    { value: 'pt', label: t('settings.voice.lang.pt'), textValue: 'pt' },
                    { value: 'en', label: t('settings.voice.lang.en'), textValue: 'en' },
                    { value: 'es', label: t('settings.voice.lang.es'), textValue: 'es' },
                  ]} />
                </div>
              </div>

              {/* Capture mode */}
              <div>
                <p className="cb-settings-label block mb-1">{t('settings.voice.capture')}</p>
                <div className="grid grid-cols-2 gap-1">
                  <button
                    onClick={() => setAudioConfig((c: any) => ({ ...c, captureMode: 'hold' }))}
                    aria-pressed={(audioConfig?.captureMode ?? 'hold') === 'hold'}
                    className="ui-button ui-button-variant-outline cb-settings-choice text-center text-sm"
                  >{t('settings.voice.hold')}</button>
                  <button
                    onClick={() => setAudioConfig((c: any) => ({ ...c, captureMode: 'toggle' }))}
                    aria-pressed={audioConfig?.captureMode === 'toggle'}
                    className="ui-button ui-button-variant-outline cb-settings-choice text-center text-sm"
                  >{t('settings.voice.toggle')}</button>
                </div>
              </div>

              {/* Interaction mode */}
              <div>
                <p className="cb-settings-label block mb-1">{t('settings.voice.mode')}</p>
                <button
                  onClick={() => {
                    const cur = normalizedVoiceMode(audioConfig?.interactionMode);
                    const next = cur === 'coding' ? 'conversation' : 'coding';
                    setAudioConfig((c: any) => ({ ...c, interactionMode: next, outputMode: outputModeForInteractionMode(next) }));
                  }}
                  className="ui-button ui-button-variant-outline ui-button-size-sm w-full"
                >
                  {normalizedVoiceMode(audioConfig?.interactionMode) === 'coding' ? t('settings.voice.modeCode') : t('settings.voice.modeChat')}
                </button>
              </div>

              <details className="cb-voice-advanced">
                <summary>{t('settings.voice.advanced')}</summary>
                <div className="space-y-3">
              <div className="space-y-2">
                  <div>
                    <p className="cb-settings-label block mb-1">{t('settings.voice.binary')}</p>
                    <input
                      value={audioConfig?.localBinaryPath ?? ''}
                      onChange={e => setAudioConfig((c: any) => ({ ...c, localBinaryPath: e.target.value }))}
                      className="ui-input w-full"
                      placeholder={t('settings.voice.binaryPlaceholder')}
                    />
                  </div>
                  <div>
                    <p className="cb-settings-label block mb-1">{t('settings.voice.localModel')}</p>
                    <input
                      value={audioConfig?.localModelPath ?? ''}
                      onChange={e => setAudioConfig((c: any) => ({ ...c, localModelPath: e.target.value }))}
                      className="ui-input w-full"
                      placeholder={t('settings.voice.localModelPlaceholder')}
                    />
                    <p className="cb-settings-note mt-1">{t('settings.voice.localFooter')}</p>
                  </div>
              </div>
              {/* Chunk ms + Target WPM */}
              <div className="space-y-2">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <p className="cb-settings-label block">{t('settings.voice.chunk')}</p>
                    <span className="text-xs text-cb-fg-2">{((audioConfig?.chunkMs ?? 2800) / 1000).toFixed(1)}s</span>
                  </div>
                  <input type="range" min={1800} max={6000} step={100}
                    value={audioConfig?.chunkMs ?? 2800}
                    onChange={e => setAudioConfig((c: any) => ({ ...c, chunkMs: Number(e.target.value) }))}
                    className="w-full" />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <p className="cb-settings-label block">{t('settings.voice.pace')}</p>
                    <span className="text-xs text-cb-fg-2">{t('settings.voice.wpm', { wpm: audioConfig?.targetWpm ?? 150 })}</span>
                  </div>
                  <input type="range" min={80} max={240} step={5}
                    value={audioConfig?.targetWpm ?? 150}
                    onChange={e => setAudioConfig((c: any) => ({ ...c, targetWpm: Number(e.target.value) }))}
                    className="w-full" />
                </div>
              </div>

              {/* STT Prompt */}
              <div>
                <p className="cb-settings-label block mb-1">{t('settings.voice.prompt')}</p>
                <input
                  value={audioConfig?.prompt ?? ''}
                  onChange={e => setAudioConfig((c: any) => ({ ...c, prompt: e.target.value }))}
                  className="ui-input w-full"
                  placeholder={t('settings.voice.promptExample')}
                />
              </div>
                </div>
              </details>

              {/* Save button */}
              <div className="cb-voice-save flex items-center gap-2 pt-1">
                <button
                  onClick={async () => {
                    if (!audioConfig) return;
                    setAudioBusy(true);
                    setAudioMsg(null);
                    try {
                      const patch: any = {
                        localBinaryPath: audioConfig.localBinaryPath,
                        localModelPath: audioConfig.localModelPath,
                        language: audioConfig.language,
                        prompt: audioConfig.prompt,
                        chunkMs: audioConfig.chunkMs,
                        outputMode: audioConfig.outputMode,
                        captureMode: audioConfig.captureMode,
                        interactionMode: audioConfig.interactionMode,
                        targetWpm: audioConfig.targetWpm,
                      };
                      const res = await (window as any).codeBrainApp?.audio?.saveConfig(patch);
                      if (res?.ok && res.config) {
                        setAudioConfig(res.config);
                        setAudioMsg(t('settings.voice.saved'));
                      } else {
                        setAudioMsg(t('settings.saveFailed'));
                      }
                    } catch { setAudioMsg(t('settings.saveFailed')); }
                    finally { setAudioBusy(false); setTimeout(() => setAudioMsg(null), 3000); }
                  }}
                  disabled={audioBusy || !audioConfig}
                  className="ui-button ui-button-variant-default ui-button-size-sm"
                >
                  {audioBusy ? <RefreshCw size={12} strokeWidth={1.5} className="animate-spin" /> : <Save size={12} strokeWidth={1.5} />}
                  {audioBusy ? t('settings.saving') : t('settings.voice.save')}
                </button>
                {audioMsg && <p className="text-xs text-cb-fg-2">{audioMsg}</p>}
              </div>
            </div>
  );
}
