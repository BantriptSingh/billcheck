import { apiRequest } from './apiClient';

const MAX_IMAGE_EDGE_PX = 2500;
const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

async function shrinkImageIfNeeded(file: File): Promise<{ blob: Blob; contentType: string }> {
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

    if (longest <= MAX_IMAGE_EDGE_PX && file.size <= 4 * 1024 * 1024) {
      return {
        blob: file,
        contentType: mime,
      };
    }

    const scale = longest > MAX_IMAGE_EDGE_PX ? MAX_IMAGE_EDGE_PX / longest : 1;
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

    const outType = mime === 'image/png' ? 'image/png' : 'image/jpeg';
    const outBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Could not prepare the photo for upload.'))),
        outType,
        outType === 'image/jpeg' ? 0.88 : undefined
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

export async function uploadInvoiceToStorage(
  companyId: string,
  file: File
): Promise<{ storagePath: string; previewObjectUrl: string }> {
  const isPdf = file.type === 'application/pdf';
  if (!file.type.startsWith('image/') && !isPdf) {
    throw new Error('Please choose a photo (JPG, PNG, WebP, HEIC) or PDF invoice.');
  }

  const prepared = await shrinkImageIfNeeded(file);
  if (prepared.blob.size > MAX_FILE_BYTES) {
    throw new Error('Please pick a photo or PDF smaller than 10 MB.');
  }

  // Request a short-lived server-issued V4 signed upload URL (direct browser storage access is denied)
  const signed = await apiRequest<{
    uploadUrl: string;
    storagePath: string;
    contentType: string;
  }>('/api/invoices/upload-url', {
    method: 'POST',
    body: {
      companyId,
      contentType: prepared.contentType,
      sizeBytes: prepared.blob.size,
      fileName: file.name || (isPdf ? 'invoice.pdf' : 'invoice.jpg'),
    },
  });

  const putRes = await fetch(signed.uploadUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': signed.contentType || prepared.contentType,
    },
    body: prepared.blob,
  });

  if (!putRes.ok) {
    throw new Error('Could not upload the invoice file. Please try again.');
  }

  const previewObjectUrl = URL.createObjectURL(prepared.blob);
  return { storagePath: signed.storagePath, previewObjectUrl };
}
