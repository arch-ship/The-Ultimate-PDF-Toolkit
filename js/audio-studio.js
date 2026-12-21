import { showToast, formatBytes } from './utils.js';

/**
 * 100% Client-Side Audio Studio using native Web Audio API.
 * Features: Waveform visualization, Trim (Start/End seconds), Fade In/Out,
 * Volume Gain, and lossless WAV export.
 */
let audioCtx = null;
let decodedBuffer = null;
let sourceFileName = 'audio';
let initialized = false;

export function initAudioStudio() {
  if (initialized) return;
  initialized = true;

  const fileInput = document.getElementById('audio-file-input');
  document.getElementById('btn-audio-upload')?.addEventListener('click', () => {
    fileInput.value = '';
    fileInput.click();
  });

  fileInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const arr = await file.arrayBuffer();
      decodedBuffer = await audioCtx.decodeAudioData(arr);
      sourceFileName = file.name.replace(/\.[^.]+$/, '');

      document.getElementById('audio-meta-info').textContent =
        `${file.name} • ${decodedBuffer.duration.toFixed(1)}s • ${decodedBuffer.numberOfChannels}ch • ${decodedBuffer.sampleRate} Hz`;

      const startEl = document.getElementById('audio-trim-start');
      const endEl = document.getElementById('audio-trim-end');
      startEl.value = '0';
      startEl.max = String(decodedBuffer.duration.toFixed(1));
      endEl.value = String(decodedBuffer.duration.toFixed(1));
      endEl.max = String(decodedBuffer.duration.toFixed(1));

      document.getElementById('audio-controls-panel')?.classList.remove('hidden');
      drawWaveform(decodedBuffer);
      showToast(`Loaded audio "${file.name}".`, 'success');
    } catch {
      showToast('Could not decode audio file. Try MP3, WAV, or OGG.', 'error');
    }
  });

  document.getElementById('audio-gain')?.addEventListener('input', (e) => {
    document.getElementById('audio-gain-label').textContent = `${Math.round(parseFloat(e.target.value) * 100)}%`;
  });

  document.getElementById('btn-audio-export')?.addEventListener('click', () => {
    if (!decodedBuffer) {
      showToast('Upload an audio file first.', 'warning');
      return;
    }
    const startSec = Math.max(0, parseFloat(document.getElementById('audio-trim-start').value) || 0);
    const endSec = Math.min(decodedBuffer.duration, parseFloat(document.getElementById('audio-trim-end').value) || decodedBuffer.duration);
    const gain = parseFloat(document.getElementById('audio-gain').value) || 1;
    const fadeIn = Math.max(0, parseFloat(document.getElementById('audio-fade-in').value) || 0);
    const fadeOut = Math.max(0, parseFloat(document.getElementById('audio-fade-out').value) || 0);

    if (endSec <= startSec) {
      showToast('End time must be greater than start time.', 'warning');
      return;
    }

    const wavBlob = renderTrimmedWav(decodedBuffer, startSec, endSec, gain, fadeIn, fadeOut);
    window.saveAs(wavBlob, `${sourceFileName}_edited.wav`);
    showToast(`Exported WAV (${formatBytes(wavBlob.size)}).`, 'success');
  });
}

function drawWaveform(buffer) {
  const canvas = document.getElementById('audio-waveform-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const data = buffer.getChannelData(0);
  const step = Math.ceil(data.length / w);
  const mid = h / 2;

  ctx.fillStyle = '#4f46e5';
  for (let i = 0; i < w; i++) {
    let min = 1, max = -1;
    for (let j = 0; j < step; j++) {
      const val = data[i * step + j] || 0;
      if (val < min) min = val;
      if (val > max) max = val;
    }
    const y = (1 + min) * mid;
    const barH = Math.max(1, (max - min) * mid);
    ctx.fillRect(i, y, 1, barH);
  }
}

function renderTrimmedWav(buffer, startSec, endSec, gain, fadeInSec, fadeOutSec) {
  const sr = buffer.sampleRate;
  const numCh = buffer.numberOfChannels;
  const startSample = Math.floor(startSec * sr);
  const endSample = Math.floor(endSec * sr);
  const totalSamples = Math.max(1, endSample - startSample);
  const fadeInSamples = Math.floor(fadeInSec * sr);
  const fadeOutSamples = Math.floor(fadeOutSec * sr);

  const byteRate = sr * numCh * 2;
  const dataSize = totalSamples * numCh * 2;
  const ab = new ArrayBuffer(44 + dataSize);
  const view = new DataView(ab);

  const writeStr = (off, str) => { for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i)); };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numCh, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, numCh * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < totalSamples; i++) {
    let env = 1;
    if (fadeInSamples > 0 && i < fadeInSamples) env = i / fadeInSamples;
    if (fadeOutSamples > 0 && i > totalSamples - fadeOutSamples) {
      env = Math.min(env, (totalSamples - i) / fadeOutSamples);
    }
    for (let ch = 0; ch < numCh; ch++) {
      const sample = buffer.getChannelData(ch)[startSample + i] * gain * env;
      const clamped = Math.max(-1, Math.min(1, sample));
      view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([ab], { type: 'audio/wav' });
}
