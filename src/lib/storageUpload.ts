export const MAX_INVOICE_FILE_BYTES = 3 * 1024 * 1024; // 3 MB after compression
const MAX_PREVIEW_DATA_URL_CHARS = 650_000; // Fits safely inside Firestore 1 MiB document limit

const OFFICE_MIME_BY_EXT: Record<string, string> = {
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.csv': 'text/csv',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

function getFileExtension(name: string): string {
  const lower = (name || '').trim().toLowerCase();
  const dot = lower.lastIndexOf('.');
  return dot >= 0 ? lower.slice(dot) : '';
}

function isSupportedOfficeFile(file: File): boolean {
  const ext = getFileExtension(file.name);
  if (ext in OFFICE_MIME_BY_EXT) return true;
  const mime = (file.type || '').toLowerCase();
  return (
    mime === OFFICE_MIME_BY_EXT['.xlsx'] ||
    mime === OFFICE_MIME_BY_EXT['.docx'] ||
    mime === 'text/csv' ||
    mime === 'application/csv'
  );
}

function resolveDeclaredMime(file: File): string {
  const ext = getFileExtension(file.name);
  if (ext in OFFICE_MIME_BY_EXT) return OFFICE_MIME_BY_EXT[ext];
  if (file.type) return file.type;
  if (ext === '.pdf') return 'application/pdf';
  return 'application/octet-stream';
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not decode this photo. Try a JPG, PNG, or WebP image.'));
    };
    img.src = url;
  });
}

function renderCanvasBlob(
  img: HTMLImageElement,
  maxEdge: number,
  quality: number
): Promise<Blob | null> {
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const longest = Math.max(w, h);
  const scale = longest > maxEdge ? maxEdge / longest : 1;
  const targetW = Math.max(1, Math.round(w * scale));
  const targetH = Math.max(1, Math.round(h * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.resolve(null);
  ctx.drawImage(img, 0, 0, targetW, targetH);

  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/jpeg', quality);
  });
}

async function compressPhotoUnderLimit(file: File): Promise<{ blob: Blob; contentType: string }> {
  const img = await loadImage(file);
  const attempts: Array<{ maxEdge: number; quality: number }> = [
    { maxEdge: 2200, quality: 0.84 },
    { maxEdge: 1800, quality: 0.74 },
    { maxEdge: 1400, quality: 0.62 },
  ];

  let bestBlob: Blob = file;
  let bestType = file.type || 'image/jpeg';

  for (const step of attempts) {
    const blob = await renderCanvasBlob(img, step.maxEdge, step.quality);
    if (!blob) continue;
    if (blob.size < bestBlob.size || bestBlob === file) {
      bestBlob = blob;
      bestType = 'image/jpeg';
    }
    if (blob.size <= MAX_INVOICE_FILE_BYTES) {
      return { blob, contentType: 'image/jpeg' };
    }
  }

  return { blob: bestBlob, contentType: bestType };
}

async function createCompactImagePreview(file: File): Promise<string | null> {
  try {
    const img = await loadImage(file);
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    const longest = Math.max(w, h);
    const scale = longest > 900 ? 900 / longest : 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    let dataUrl = canvas.toDataURL('image/jpeg', 0.68);
    if (dataUrl.length > MAX_PREVIEW_DATA_URL_CHARS) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.5);
    }
    return dataUrl.length <= MAX_PREVIEW_DATA_URL_CHARS ? dataUrl : null;
  } catch {
    return null;
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.readAsDataURL(blob);
  });
}

async function sha256Hex(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export interface PreparedInvoiceUpload {
  fileName: string;
  contentType: string;
  sizeBytes: number;
  fileBase64: string;
  fileHash: string;
  previewDataUrl: string | null;
  previewObjectUrl: string;
}

/**
 * Compresses photos before upload, enforces the 3 MB limit after compression,
 * computes a SHA-256 file hash, and creates a compact Firestore preview when possible.
 * Never uses Firebase Storage.
 */
export async function prepareInvoiceUpload(file: File): Promise<PreparedInvoiceUpload> {
  const isPdf = file.type === 'application/pdf' || getFileExtension(file.name) === '.pdf';
  const isImage = file.type.startsWith('image/');
  const isOffice = isSupportedOfficeFile(file);

  if (!isPdf && !isImage && !isOffice) {
    throw new Error(
      'Unsupported file type. Upload a PDF, photo (JPG/PNG/WebP/HEIC), Excel (.xlsx), CSV (.csv), or Word (.docx) file.'
    );
  }

  let uploadBlob: Blob = file;
  let contentType = resolveDeclaredMime(file);
  let previewDataUrl: string | null = null;
  let previewObjectUrl = '';

  if (isImage) {
    if (file.type === 'image/jpeg' || file.type === 'image/png' || file.type === 'image/webp') {
      const compressed = await compressPhotoUnderLimit(file);
      uploadBlob = compressed.blob;
      contentType = compressed.contentType;
      previewDataUrl = await createCompactImagePreview(file);
    }
    previewObjectUrl = URL.createObjectURL(uploadBlob);
  } else if (isPdf) {
    contentType = 'application/pdf';
    previewObjectUrl = URL.createObjectURL(uploadBlob);
  }

  if (uploadBlob.size > MAX_INVOICE_FILE_BYTES) {
    if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
    throw new Error(
      'File is larger than the 3 MB limit after compression. Please use a smaller file or lower-resolution photo.'
    );
  }

  const [dataUrl, fileHash] = await Promise.all([
    blobToDataUrl(uploadBlob),
    sha256Hex(uploadBlob),
  ]);

  // Keep compact PDF preview inside Firestore only if it comfortably fits the 1 MiB doc ceiling
  if (isPdf && dataUrl.length <= MAX_PREVIEW_DATA_URL_CHARS) {
    previewDataUrl = dataUrl;
  }

  const commaIdx = dataUrl.indexOf(',');
  const fileBase64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;

  return {
    fileName: file.name || 'invoice',
    contentType,
    sizeBytes: uploadBlob.size,
    fileBase64,
    fileHash,
    previewDataUrl,
    previewObjectUrl,
  };
}
