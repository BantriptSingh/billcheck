import { fileTypeFromBuffer } from 'file-type';
import { PDFDocument } from 'pdf-lib';
import {
  detectOfficeOpenXmlKind,
  DocumentParseError,
  parseCsvBuffer,
  parseDocxBuffer,
  parseXlsxBuffer,
} from './documentParser.js';

export const MAX_INVOICE_FILE_BYTES = 3 * 1024 * 1024; // 3 MB
export const MAX_PDF_PAGES = 5;

const ALLOWED_BINARY_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
  'application/pdf',
]);

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const CSV_MIME = 'text/csv';

export interface ValidatedInvoiceFile {
  kind: 'binary' | 'text';
  mimeType: string;
  sizeBytes: number;
  pageCount: number;
  extractedText?: string;
  fileKindLabel?: string;
}

export class FileValidationError extends Error {
  statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'FileValidationError';
    this.statusCode = statusCode;
  }
}

export async function validateInvoiceBuffer(
  buffer: Buffer,
  hints?: { fileName?: string; declaredMimeType?: string }
): Promise<ValidatedInvoiceFile> {
  if (!buffer || buffer.length === 0) {
    throw new FileValidationError(400, 'The uploaded file is empty.');
  }

  if (buffer.length > MAX_INVOICE_FILE_BYTES) {
    throw new FileValidationError(
      413,
      'File is larger than the 3 MB limit after compression. Please use a smaller file or lower-resolution photo.'
    );
  }

  const detected = await fileTypeFromBuffer(buffer);
  const declaredName = (hints?.fileName || '').trim().toLowerCase();
  const declaredMime = (hints?.declaredMimeType || '').trim().toLowerCase();

  // 1. Standard image or PDF detected via magic bytes
  if (detected && ALLOWED_BINARY_MIMES.has(detected.mime)) {
    let pageCount = 1;
    if (detected.mime === 'application/pdf') {
      try {
        const pdfDoc = await PDFDocument.load(buffer, { ignoreEncryption: false });
        pageCount = pdfDoc.getPageCount();
      } catch {
        throw new FileValidationError(
          400,
          'This PDF could not be opened. It may be password-protected or damaged.'
        );
      }

      if (pageCount < 1) {
        throw new FileValidationError(400, 'This PDF has no pages.');
      }
      if (pageCount > MAX_PDF_PAGES) {
        throw new FileValidationError(
          400,
          `PDF has ${pageCount} pages. Please upload an invoice with ${MAX_PDF_PAGES} pages or fewer.`
        );
      }
    }

    return {
      kind: 'binary',
      mimeType: detected.mime,
      sizeBytes: buffer.length,
      pageCount,
    };
  }

  // 2. Office Open XML (.xlsx or .docx) verified by ZIP container contents (never trust filename alone)
  if (
    detected &&
    (detected.mime === 'application/zip' ||
      detected.mime === XLSX_MIME ||
      detected.mime === DOCX_MIME ||
      detected.ext === 'xlsx' ||
      detected.ext === 'docx')
  ) {
    const officeKind = await detectOfficeOpenXmlKind(buffer);
    if (officeKind === 'xlsx') {
      try {
        const extractedText = await parseXlsxBuffer(buffer);
        return {
          kind: 'text',
          mimeType: XLSX_MIME,
          sizeBytes: buffer.length,
          pageCount: 1,
          extractedText,
          fileKindLabel: 'Excel (.xlsx) spreadsheet',
        };
      } catch (err) {
        if (err instanceof DocumentParseError) {
          throw new FileValidationError(err.statusCode, err.message);
        }
        throw new FileValidationError(400, 'Could not read this Excel (.xlsx) file.');
      }
    }
    if (officeKind === 'docx') {
      try {
        const extractedText = await parseDocxBuffer(buffer);
        return {
          kind: 'text',
          mimeType: DOCX_MIME,
          sizeBytes: buffer.length,
          pageCount: 1,
          extractedText,
          fileKindLabel: 'Word (.docx) document',
        };
      } catch (err) {
        if (err instanceof DocumentParseError) {
          throw new FileValidationError(err.statusCode, err.message);
        }
        throw new FileValidationError(400, 'Could not read this Word (.docx) document.');
      }
    }
  }

  // 3. CSV plain text (only when no binary signature matched AND declared as CSV)
  const looksLikeCsvHint =
    declaredName.endsWith('.csv') ||
    declaredMime === CSV_MIME ||
    declaredMime === 'application/csv' ||
    declaredMime === 'application/vnd.ms-excel';
  if (!detected && looksLikeCsvHint) {
    try {
      const extractedText = parseCsvBuffer(buffer);
      return {
        kind: 'text',
        mimeType: CSV_MIME,
        sizeBytes: buffer.length,
        pageCount: 1,
        extractedText,
        fileKindLabel: 'CSV (.csv) spreadsheet',
      };
    } catch (err) {
      if (err instanceof DocumentParseError) {
        throw new FileValidationError(err.statusCode, err.message);
      }
      throw new FileValidationError(400, 'Could not read this CSV file.');
    }
  }

  throw new FileValidationError(
    400,
    'Unsupported file type. Please upload a PDF, photo (JPG/PNG/WebP/HEIC), Excel (.xlsx), CSV (.csv), or Word (.docx) file.'
  );
}
