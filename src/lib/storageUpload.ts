const MAX_IMAGE_EDGE_PX = 2500;
const PREVIEW_IMAGE_EDGE_PX = 1200;
const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_SNAPSHOT_DATA_URL_CHARS = 700_000;

export interface PreparedInvoiceUpload {
  fileBase64: string;
  contentType: string;
  sizeBytes: number;
  fileHash: string;
  previewDataUrl: string | null;
  previewObjectUrl: string;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.readAsDataURL(blob);
  });
}

async function computeSha256Hex(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const hashBuf = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return `${blob.size}-${Date.now()}`;
}

async function resizeImageBlob(
  file: File,
  maxEdge: number,
  jpegQuality: number
): Promise<{ blob: Blob; contentType: string }> {
  const mime = file.type.toLowerCase();
  if (!mime.startsWith('image/') || mime === 'image/gif') {
    return {
      blob: file,
      contentType: mime || 'application/octet-stream',
    };
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read the selected photo.'));
      el.src = objectUrl;
    });

    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    const longest = Math.max(width, height);

    if (longest <= maxEdge && file.size <= 3 * 1024 * 1024 && jpegQuality >= 0.85) {
      return {
        blob: file,
        contentType: mime,
      };
    }

    const scale = longest > maxEdge ? maxEdge / longest : 1;
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { blob: file, contentType: mime };
    }
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const outType = jpegQuality < 0.85 ? 'image/jpeg' : mime === 'image/png' ? 'image/png' : 'image/jpeg';
    const outBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Could not prepare the photo for checking.'))),
        outType,
        outType === 'image/jpeg' ? jpegQuality : undefined
      );
    });

    return {
      blob: outBlob,
      contentType: outType,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function prepareInvoiceUpload(file: File): Promise<PreparedInvoiceUpload> {
  const isPdf = file.type === 'application/pdf';
  if (!file.type.startsWith('image/') && !isPdf) {
    throw new Error('Please choose a photo (JPG, PNG, WebP, HEIC) or PDF invoice.');
  }

  const prepared = await resizeImageBlob(file, MAX_IMAGE_EDGE_PX, 0.88);
  if (prepared.blob.size > MAX_FILE_BYTES) {
    throw new Error('Please pick a photo or PDF smaller than 10 MB.');
  }

  const [fullDataUrl, fileHash] = await Promise.all([
    blobToDataUrl(prepared.blob),
    computeSha256Hex(prepared.blob),
  ]);

  const fileBase64 = fullDataUrl.includes(',')
    ? fullDataUrl.slice(fullDataUrl.indexOf(',') + 1)
    : fullDataUrl;

  let previewDataUrl: string | null = null;
  if (isPdf) {
    if (fullDataUrl.length <= MAX_SNAPSHOT_DATA_URL_CHARS) {
      previewDataUrl = fullDataUrl;
    }
  } else {
    try {
      const compact = await resizeImageBlob(file, PREVIEW_IMAGE_EDGE_PX, 0.72);
      const compactUrl = await blobToDataUrl(compact.blob);
      if (compactUrl.length <= MAX_SNAPSHOT_DATA_URL_CHARS) {
        previewDataUrl = compactUrl;
      }
    } catch {
      previewDataUrl = fullDataUrl.length <= MAX_SNAPSHOT_DATA_URL_CHARS ? fullDataUrl : null;
    }
  }

  const previewObjectUrl = URL.createObjectURL(prepared.blob);
  return {
    fileBase64,
    contentType: prepared.contentType,
    sizeBytes: prepared.blob.size,
    fileHash,
    previewDataUrl,
    previewObjectUrl,
  };
}
