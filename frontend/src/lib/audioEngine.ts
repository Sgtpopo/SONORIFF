/**
 * Renders currently active/unmuted stem audio buffers into a synchronized stereo WAV file
 * using OfflineAudioContext so users can download their custom band mix.
 */
export function encodeWavBlob(audioBuffer: AudioBuffer): Blob {
  const numChannels = Math.min(2, audioBuffer.numberOfChannels);
  const sampleRate = audioBuffer.sampleRate;
  const numFrames = audioBuffer.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);

  const channels: Float32Array[] = [];
  for (let c = 0; c < numChannels; c++) {
    channels.push(audioBuffer.getChannelData(c));
  }

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let c = 0; c < numChannels; c++) {
      const sample = Math.max(-1, Math.min(1, channels[c][i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }

  return new Blob([buffer], { type: "audio/wav" });
}

export async function renderStemMixToWav(
  tracks: { url: string; gain: number }[],
  sampleRate = 44100
): Promise<Blob> {
  if (tracks.length === 0) {
    throw new Error("No active stems selected to mix.");
  }

  const tempCtx = new AudioContext({ sampleRate });
  const decodedBuffers: { buffer: AudioBuffer; gain: number }[] = [];
  let maxLength = 0;

  try {
    for (const tr of tracks) {
      const res = await fetch(tr.url);
      if (!res.ok) throw new Error("Failed to fetch stem audio for mixdown.");
      const arrBuf = await res.arrayBuffer();
      const decoded = await tempCtx.decodeAudioData(arrBuf);
      decodedBuffers.push({ buffer: decoded, gain: tr.gain });
      maxLength = Math.max(maxLength, decoded.length);
    }
  } finally {
    await tempCtx.close();
  }

  const offline = new OfflineAudioContext(2, maxLength, sampleRate);
  for (const item of decodedBuffers) {
    const src = offline.createBufferSource();
    src.buffer = item.buffer;
    const gainNode = offline.createGain();
    gainNode.gain.value = item.gain;
    src.connect(gainNode);
    gainNode.connect(offline.destination);
    src.start(0);
  }

  const rendered = await offline.startRendering();
  return encodeWavBlob(rendered);
}
