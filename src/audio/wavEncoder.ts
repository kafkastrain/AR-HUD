const TARGET_SAMPLE_RATE = 16000;
const BASE64_CHUNK_SIZE = 8192;

function mergeFloat32Chunks(chunks: Float32Array[]): Float32Array {
  let totalLength = 0;
  for (let i = 0; i < chunks.length; i++) {
    totalLength += chunks[i].length;
  }

  const merged = new Float32Array(totalLength);
  let offset = 0;
  for (let i = 0; i < chunks.length; i++) {
    merged.set(chunks[i], offset);
    offset += chunks[i].length;
  }
  return merged;
}

function downsampleLinear(
  samples: Float32Array,
  inputRate: number,
  outputRate: number,
): Float32Array {
  if (inputRate === outputRate || samples.length === 0) {
    return samples;
  }

  const ratio = inputRate / outputRate;
  const outputLength = Math.max(1, Math.floor(samples.length / ratio));
  const result = new Float32Array(outputLength);

  for (let i = 0; i < outputLength; i++) {
    const srcPos = i * ratio;
    const idx0 = Math.floor(srcPos);
    const idx1 = Math.min(idx0 + 1, samples.length - 1);
    const frac = srcPos - idx0;
    result[i] = samples[idx0] * (1 - frac) + samples[idx1] * frac;
  }

  return result;
}

/**
 * Gently lifts genuinely audible soft speech without amplifying quiet
 * background room noise or fan hum into phantom static.
 */
function normalizeQuietSpeech(samples: Float32Array): Float32Array {
  let maxAbs = 0;
  for (let i = 0; i < samples.length; i++) {
    const abs = Math.abs(samples[i]);
    if (abs > maxAbs) maxAbs = abs;
  }

  // Never boost very quiet audio (ambient hum/room noise) or already-loud speech
  if (maxAbs < 0.035 || maxAbs >= 0.45) {
    return samples;
  }

  const gain = Math.min(2.6, 0.68 / maxAbs);
  const normalized = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    normalized[i] = Math.max(-1, Math.min(1, samples[i] * gain));
  }
  return normalized;
}

function writeAscii(view: DataView, offset: number, str: string): void {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

function uint8ToBase64Chunked(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += BASE64_CHUNK_SIZE) {
    const end = Math.min(offset + BASE64_CHUNK_SIZE, bytes.length);
    const slice = bytes.subarray(offset, end);
    let chunk = '';
    for (let i = 0; i < slice.length; i++) {
      chunk += String.fromCharCode(slice[i]);
    }
    parts.push(chunk);
  }
  return btoa(parts.join(''));
}

/**
 * Synchronously downsamples a live Float32 audio frame to 16kHz signed 16-bit
 * little-endian PCM and encodes to Base64 for real-time Gemini Live streaming.
 */
export function encodeFloat32ToPcm16Base64(
  samples: Float32Array,
  inputSampleRate: number,
): string {
  const downsampled = downsampleLinear(samples, inputSampleRate, TARGET_SAMPLE_RATE);
  const buffer = new ArrayBuffer(downsampled.length * 2);
  const view = new DataView(buffer);

  for (let i = 0; i < downsampled.length; i++) {
    const clamped = Math.max(-1, Math.min(1, downsampled[i]));
    const pcm16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    view.setInt16(i * 2, pcm16, true);
  }

  return uint8ToBase64Chunked(new Uint8Array(buffer));
}

/**
 * Synchronously merges Float32 chunks, linearly downsamples to 16kHz mono,
 * normalizes quiet microphone gain, writes a standard 44-byte RIFF/WAVE 16-bit
 * PCM header, and encodes to Base64 using an 8,192-byte chunked loop.
 */
export function encodeChunksToWavBase64(
  chunks: Float32Array[],
  inputSampleRate: number,
): string {
  const merged = mergeFloat32Chunks(chunks);
  const downsampled = downsampleLinear(merged, inputSampleRate, TARGET_SAMPLE_RATE);
  const prepared = normalizeQuietSpeech(downsampled);

  const numSamples = prepared.length;
  const dataByteLength = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  // Standard 44-byte RIFF/WAVE PCM header (mono, 16kHz, 16-bit)
  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM subchunk size
  view.setUint16(20, 1, true); // Audio format = PCM
  view.setUint16(22, 1, true); // Channels = 1 (mono)
  view.setUint32(24, TARGET_SAMPLE_RATE, true); // Sample rate
  view.setUint32(28, TARGET_SAMPLE_RATE * 2, true); // Byte rate (sampleRate * channels * 2)
  view.setUint16(32, 2, true); // Block align (channels * 2)
  view.setUint16(34, 16, true); // Bits per sample
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataByteLength, true);

  let byteOffset = 44;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, prepared[i]));
    const pcm16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    view.setInt16(byteOffset, pcm16, true);
    byteOffset += 2;
  }

  return uint8ToBase64Chunked(new Uint8Array(buffer));
}
