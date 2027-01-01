import { fileTypeFromBuffer } from 'file-type';
import { PDFDocument } from 'pdf-lib';

export const MAX_INVOICE_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_PDF_PAGES = 5;

export const ALLOWED_INVOICE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
  'application/pdf',
]);

export class FileValidationError extends Error {
  statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'FileValidationError';
    this.statusCode = statusCode;
  }
}

export interface ValidatedInvoiceFile {
  mimeType: string;
  extension: string;
  sizeBytes: number;
  pageCount: number;
}

export function assertValidCompanyStoragePath(companyId: string, storagePath: string): string {
  const cleanCompany = String(companyId || '').trim();
  const cleanPath = String(storagePath || '').trim().replace(/^\/+/, '');
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanCompany)) {
    throw new FileValidationError(400, 'Invalid company ID.');
  }
  const expectedPrefix = `companies/${cleanCompany}/invoices/`;
  if (
    !cleanPath.startsWith(expectedPrefix) ||
    cleanPath.includes('..') ||
    cleanPath.includes('\\') ||
    cleanPath.length > 512
  ) {
    throw new FileValidationError(403, 'File path must belong to this company.');
  }
  return cleanPath;
}

export async function validateInvoiceBuffer(buffer: Buffer): Promise<ValidatedInvoiceFile> {
  if (!buffer || buffer.length === 0) {
    throw new FileValidationError(400, 'Uploaded file is empty.');
  }
  if (buffer.length > MAX_INVOICE_FILE_BYTES) {
    throw new FileValidationError(413, 'File is larger than the 10 MB limit.');
  }

  const detected = await fileTypeFromBuffer(buffer);
  if (!detected || !ALLOWED_INVOICE_MIMES.has(detected.mime)) {
    throw new FileValidationError(
      400,
      'Only JPG, PNG, WebP, HEIC images and PDF files are allowed.'
    );
  }

  let pageCount = 1;
  if (detected.mime === 'application/pdf') {
    let pdf: PDFDocument;
    try {
      pdf = await PDFDocument.load(buffer, { ignoreEncryption: true });
    } catch {
      throw new FileValidationError(400, 'This PDF file appears corrupted or unreadable.');
    }
    pageCount = pdf.getPageCount();
    if (pageCount < 1) {
      throw new FileValidationError(400, 'This PDF contains no pages.');
    }
    if (pageCount > MAX_PDF_PAGES) {
      throw new FileValidationError(
        400,
        `This PDF has ${pageCount} pages. The maximum allowed is ${MAX_PDF_PAGES} pages.`
      );
    }
  }

  return {
    mimeType: detected.mime,
    extension: detected.ext,
    sizeBytes: buffer.length,
    pageCount,
  };
}
