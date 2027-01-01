import { ref, uploadBytes } from 'firebase/storage';
import { storage } from './firebase';

const MAX_IMAGE_EDGE_PX = 2500;
const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

function makeInvoiceId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 18);
  return `inv-${rand}`;
}

function sanitizeFileName(name: string, fallbackExt: string): string {
  const base = (name || `invoice.${fallbackExt}`)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return base || `invoice.${fallbackExt}`;
}

async function shrinkImageIfNeeded(file: File): Promise<{ blob: Blob; contentType: string; ext: string }> {
  const mime = file.type.toLowerCase();
  if (!mime.startsWith('image/') || mime === 'image/gif') {
    return {
      blob: file,
      contentType: mime || 'application/octet-stream',
      ext: mime === 'application/pdf' ? 'pdf' : 'bin',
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
        ext: mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg',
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
      return { blob: file, contentType: mime, ext: 'jpg' };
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
      ext: outType === 'image/png' ? 'png' : 'jpg',
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function uploadInvoiceToStorage(
  companyId: string,
  file: File
): Promise<{ invoiceId: string; storagePath: string; previewObjectUrl: string }> {
  const isPdf = file.type === 'application/pdf';
  if (!file.type.startsWith('image/') && !isPdf) {
    throw new Error('Please choose a photo (JPG, PNG, WebP) or PDF invoice.');
  }

  const prepared = await shrinkImageIfNeeded(file);
  if (prepared.blob.size > MAX_FILE_BYTES) {
    throw new Error('Please pick a photo or PDF smaller than 10 MB.');
  }

  const invoiceId = makeInvoiceId();
  const safeName = sanitizeFileName(file.name, prepared.ext);
  const storagePath = `companies/${companyId}/invoices/${invoiceId}/${safeName}`;
  const storageRef = ref(storage, storagePath);

  await uploadBytes(storageRef, prepared.blob, {
    contentType: prepared.contentType,
    customMetadata: {
      companyId,
      invoiceId,
    },
  });

  const previewObjectUrl = URL.createObjectURL(prepared.blob);
  return { invoiceId, storagePath, previewObjectUrl };
}
