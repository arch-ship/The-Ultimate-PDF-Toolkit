import { showToast, showProgress, updateProgress, hideProgress, loadScriptOnce, formatBytes } from './utils.js';

/**
 * Lazy-Loaded Video Studio powered by FFmpeg.wasm.
 * Only downloads the FFmpeg script when the user actually opens Video Studio
 * and clicks "Load Video Engine" or processes a file.
 * Requires COOP/COEP headers on Vercel (included in vercel.json).
 */
let initialized = false;
let ffmpegInstance = null;
let selectedVideoFile = null;

export function initVideoStudio() {
  if (initialized) return;
  initialized = true;

  const fileInput = document.getElementById('video-file-input');
  document.getElementById('btn-video-upload')?.addEventListener('click', () => {
    fileInput.value = '';
    fileInput.click();
  });

  fileInput?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    selectedVideoFile = file;
    document.getElementById('video-file-info').textContent = `${file.name} (${formatBytes(file.size)})`;
    document.getElementById('video-controls-panel')?.classList.remove('hidden');
  });

  const compatNotice = document.getElementById('video-coop-status');
  if (compatNotice) {
    compatNotice.textContent = window.crossOriginIsolated
      ? 'High-speed FFmpeg.wasm multithreading is ready on this host.'
      : 'Single-thread / preview mode: Deploy with the included vercel.json headers for full FFmpeg.wasm speed.';
  }

  document.getElementById('btn-video-run')?.addEventListener('click', processVideo);
}

async function ensureFfmpeg() {
  if (ffmpegInstance) return ffmpegInstance;
  updateProgress('Loading FFmpeg.wasm engine...', 10, 'First-time lazy download (~20–30 MB)');
  await loadScriptOnce('https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@0.11.6/dist/ffmpeg.min.js');
  if (!window.FFmpeg || !window.FFmpeg.createFFmpeg) {
    throw new Error('FFmpeg failed to load');
  }
  const ffmpeg = window.FFmpeg.createFFmpeg({ log: false });
  await ffmpeg.load();
  ffmpegInstance = ffmpeg;
  return ffmpeg;
}

async function processVideo() {
  if (!selectedVideoFile) {
    showToast('Select a video file first.', 'warning');
    return;
  }

  const mode = document.getElementById('video-mode-select')?.value || 'compress';
  const startSec = document.getElementById('video-trim-start')?.value || '0';
  const durationSec = document.getElementById('video-trim-dur')?.value || '10';

  try {
    showProgress('Preparing Video Studio...', 5);
    const ffmpeg = await ensureFfmpeg();
    const { fetchFile } = window.FFmpeg;
    const inName = 'input_video' + (selectedVideoFile.name.match(/\.[^.]+$/)?.[0] || '.mp4');
    ffmpeg.FS('writeFile', inName, await fetchFile(selectedVideoFile));

    let args = [];
    let outName = 'output.mp4';
    let mime = 'video/mp4';

    if (mode === 'compress') {
      args = ['-i', inName, '-vcodec', 'libx264', '-crf', '28', '-preset', 'veryfast', outName];
    } else if (mode === 'trim') {
      args = ['-ss', startSec, '-i', inName, '-t', durationSec, '-c', 'copy', outName];
    } else if (mode === 'mp3') {
      outName = 'audio.mp3';
      mime = 'audio/mpeg';
      args = ['-i', inName, '-vn', '-ab', '128k', outName];
    } else if (mode === 'gif') {
      outName = 'clip.gif';
      mime = 'image/gif';
      args = ['-ss', startSec, '-t', durationSec, '-i', inName, '-vf', 'fps=10,scale=480:-1:flags=lanczos', outName];
    } else if (mode === 'mute') {
      args = ['-i', inName, '-c', 'copy', '-an', outName];
    }

    updateProgress('Processing video locally...', 45, `Action: ${mode}`);
    await ffmpeg.run(...args);
    const data = ffmpeg.FS('readFile', outName);
    const blob = new Blob([data.buffer], { type: mime });
    ffmpeg.FS('unlink', inName);
    ffmpeg.FS('unlink', outName);

    const base = selectedVideoFile.name.replace(/\.[^.]+$/, '');
    window.saveAs(blob, `${base}_${mode}.${outName.split('.').pop()}`);
    hideProgress();
    showToast(`Video exported (${formatBytes(blob.size)}).`, 'success');
  } catch (err) {
    console.error(err);
    hideProgress();
    showToast('Video processing requires SharedArrayBuffer headers (included in vercel.json) and a compatible browser.', 'error', 6000);
  }
}
