const WHISPER_SAMPLE_RATE = 16_000;

/** Decode Electron's recording and send the local CLI mono PCM it can read directly. */
export async function voiceWav(recording: Blob): Promise<ArrayBuffer> {
  const context = new AudioContext();
  try {
    const audio = await context.decodeAudioData(await recording.arrayBuffer());
    const frames = Math.max(1, Math.ceil(audio.duration * WHISPER_SAMPLE_RATE));
    const resampler = new OfflineAudioContext(1, frames, WHISPER_SAMPLE_RATE);
    const source = resampler.createBufferSource();
    source.buffer = audio;
    source.connect(resampler.destination);
    source.start();
    const samples = (await resampler.startRendering()).getChannelData(0);
    const buffer = new ArrayBuffer(44 + samples.length * 2);
    const wav = new DataView(buffer);
    wav.setUint32(0, 0x52494646); // RIFF
    wav.setUint32(4, buffer.byteLength - 8, true);
    wav.setUint32(8, 0x57415645); // WAVE
    wav.setUint32(12, 0x666d7420); // fmt
    wav.setUint32(16, 16, true);
    wav.setUint16(20, 1, true);
    wav.setUint16(22, 1, true);
    wav.setUint32(24, WHISPER_SAMPLE_RATE, true);
    wav.setUint32(28, WHISPER_SAMPLE_RATE * 2, true);
    wav.setUint16(32, 2, true);
    wav.setUint16(34, 16, true);
    wav.setUint32(36, 0x64617461); // data
    wav.setUint32(40, samples.length * 2, true);
    samples.forEach((sample, index) => {
      const clamped = Math.max(-1, Math.min(1, sample));
      wav.setInt16(44 + index * 2, clamped * (clamped < 0 ? 32_768 : 32_767), true);
    });
    return buffer;
  } finally {
    await context.close();
  }
}
