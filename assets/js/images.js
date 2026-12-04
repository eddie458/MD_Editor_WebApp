// Image uploads for documents. Images larger than the server accepts are shrunk in the
// browser first (GIFs are left alone, so animations survive).
import { api } from './api.js';
import { state } from './state.js';
import { formatBytes, toast } from './ui.js';
import { stripExt } from './files.js';

const TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const MAX_SIDE = 3200;

export function isImageFile(file) {
  return !!file && TYPES.includes(file.type);
}

/** Image files in a paste or drop, if any. */
export function imageFilesFrom(dataTransfer) {
  if (!dataTransfer) return [];
  return [...(dataTransfer.files || [])].filter(isImageFile);
}

export function altTextFor(file) {
  const name = stripExt(file?.name || '').replace(/[[\]]/g, '').trim();
  return /^image$/i.test(name) || !name ? 'image' : name;
}

function canvasBlob(canvas, type, quality) {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

async function shrink(file, limit) {
  const bitmap = await createImageBitmap(file);
  try {
    let scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    for (let attempt = 0; attempt < 6; attempt++) {
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d').drawImage(bitmap, 0, 0, width, height);
      let blob = await canvasBlob(canvas, 'image/webp', 0.85);
      if (!blob || blob.type !== 'image/webp') {
        blob = await canvasBlob(canvas, file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.85);
      }
      if (blob && blob.size <= limit) return blob;
      scale *= 0.75;
    }
  } finally {
    bitmap.close?.();
  }
  throw new Error(`This image is too large for the server (up to ${formatBytes(limit)}), even after shrinking it.`);
}

/**
 * Upload an image for a document. Resolves with { url, name, mime, size, width, height }. The
 * server keeps one copy of each picture, so uploading one again gives the same name. `quiet`
 * leaves out the "Uploading…" note (imports show their own progress).
 */
export async function uploadImage(file, documentId, { quiet = false } = {}) {
  if (!isImageFile(file)) {
    throw new Error('Only PNG, JPEG, GIF and WebP images can be added.');
  }
  const limit = state.limits.upload;
  let blob = file;
  if (file.size > limit) {
    if (file.type === 'image/gif') {
      throw new Error(`This GIF is ${formatBytes(file.size)}; the server accepts images up to ${formatBytes(limit)}.`);
    }
    blob = await shrink(file, limit);
  }
  const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }[blob.type] || 'png';
  const form = new FormData();
  form.append('file', blob, `${stripExt(file.name) || 'image'}.${ext}`);
  if (documentId) form.append('document_id', String(documentId));
  const notice = blob.size > 400 * 1024 && !quiet ? toast('Uploading the image…', { timeout: 0 }) : null;
  try {
    const result = await api.upload('media.upload', form);
    return result.media;
  } finally {
    notice?.close();
  }
}

/** Ask for image files with the browser's file picker. */
export function pickImages() {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = TYPES.join(',');
    input.multiple = true;
    input.addEventListener('change', () => resolve([...input.files]));
    input.addEventListener('cancel', () => resolve([]));
    input.click();
  });
}
