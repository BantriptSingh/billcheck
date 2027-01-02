import JSZip from 'jszip';
import mammoth from 'mammoth';

const MAX_EXTRACTED_TEXT_CHARS = 40_000;
const MAX_ZIP_DECOMPRESSED_BYTES = 20 * 1024 * 1024; // 20 MB zip-bomb ceiling
const MAX_XLSX_SHEETS = 10;
const MAX_XLSX_ROWS_PER_SHEET = 500;
const MAX_XLSX_COLS_PER_ROW = 40;
const MAX_CSV_LINES = 2000;

export class DocumentParseError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'DocumentParseError';
    this.statusCode = statusCode;
  }
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

async function readZipTextSafe(
  zip: JSZip,
  entryName: string,
  budget: { remaining: number }
): Promise<string> {
  const entry = zip.file(entryName);
  if (!entry) return '';
  const buf = await entry.async('nodebuffer');
  budget.remaining -= buf.byteLength;
  if (budget.remaining < 0) {
    throw new DocumentParseError(
      400,
      'This spreadsheet or Word file is too large when unpacked. Please save a simpler copy.'
    );
  }
  return buf.toString('utf8');
}

function extractSharedStrings(xml: string): string[] {
  const strings: string[] = [];
  const siRegex = /<si\b[^>]*>([\s\S]*?)<\/si>/gi;
  let siMatch: RegExpExecArray | null;
  while ((siMatch = siRegex.exec(xml)) !== null) {
    const inner = siMatch[1];
    const parts: string[] = [];
    const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/gi;
    let tMatch: RegExpExecArray | null;
    while ((tMatch = tRegex.exec(inner)) !== null) {
      parts.push(decodeXmlEntities(tMatch[1]));
    }
    strings.push(parts.join(''));
    if (strings.length > 50_000) break;
  }
  return strings;
}

function parseWorksheetRows(xml: string, sharedStrings: string[]): string[] {
  const lines: string[] = [];
  const rowRegex = /<row\b[^>]*>([\s\S]*?)<\/row>/gi;
  let rowMatch: RegExpExecArray | null;
  let rowCount = 0;

  while ((rowMatch = rowRegex.exec(xml)) !== null && rowCount < MAX_XLSX_ROWS_PER_SHEET) {
    const rowInner = rowMatch[1];
    const cells: string[] = [];
    const cellRegex = /<c\b([^>]*)>([\s\S]*?)<\/c>/gi;
    let cellMatch: RegExpExecArray | null;
    let colCount = 0;

    while ((cellMatch = cellRegex.exec(rowInner)) !== null && colCount < MAX_XLSX_COLS_PER_ROW) {
      colCount++;
      const attrs = cellMatch[1] || '';
      const body = cellMatch[2] || '';
      const typeMatch = /\bt="([^"]+)"/i.exec(attrs);
      const cellType = typeMatch ? typeMatch[1] : '';

      let value = '';
      if (cellType === 'inlineStr') {
        const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/gi;
        const parts: string[] = [];
        let tm: RegExpExecArray | null;
        while ((tm = tRegex.exec(body)) !== null) {
          parts.push(decodeXmlEntities(tm[1]));
        }
        value = parts.join('');
      } else {
        const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/i.exec(body);
        const rawVal = vMatch ? decodeXmlEntities(vMatch[1].trim()) : '';
        if (cellType === 's') {
          const idx = Number.parseInt(rawVal, 10);
          value = Number.isFinite(idx) && idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx] : '';
        } else if (cellType === 'b') {
          value = rawVal === '1' ? 'TRUE' : 'FALSE';
        } else {
          value = rawVal;
        }
      }

      cells.push(value.replace(/\s+/g, ' ').trim());
    }

    const nonEmpty = cells.some((c) => c.length > 0);
    if (nonEmpty) {
      lines.push(cells.join(' | '));
      rowCount++;
    }
  }

  return lines;
}

export async function parseXlsxBuffer(buffer: Buffer): Promise<string> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new DocumentParseError(400, 'This Excel (.xlsx) file is damaged or could not be opened.');
  }

  const sheetPaths = Object.keys(zip.files)
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name) && !zip.files[name].dir)
    .sort((a, b) => {
      const na = Number.parseInt(a.replace(/\D/g, ''), 10) || 0;
      const nb = Number.parseInt(b.replace(/\D/g, ''), 10) || 0;
      return na - nb;
    })
    .slice(0, MAX_XLSX_SHEETS);

  if (sheetPaths.length === 0) {
    throw new DocumentParseError(400, 'No worksheets were found inside this Excel (.xlsx) file.');
  }

  const budget = { remaining: MAX_ZIP_DECOMPRESSED_BYTES };
  const sharedStringsXml = await readZipTextSafe(zip, 'xl/sharedStrings.xml', budget);
  const sharedStrings = sharedStringsXml ? extractSharedStrings(sharedStringsXml) : [];

  const sections: string[] = [];
  for (let i = 0; i < sheetPaths.length; i++) {
    const xml = await readZipTextSafe(zip, sheetPaths[i], budget);
    const rows = parseWorksheetRows(xml, sharedStrings);
    if (rows.length > 0) {
      sections.push(`--- Sheet ${i + 1} ---\n${rows.join('\n')}`);
    }
  }

  const text = sections.join('\n\n').trim();
  if (!text) {
    throw new DocumentParseError(400, 'This Excel spreadsheet appears empty.');
  }
  return text.slice(0, MAX_EXTRACTED_TEXT_CHARS);
}

export function parseCsvBuffer(buffer: Buffer): string {
  // Reject binary files masquerading as CSV (NUL bytes or excessive non-printable control chars)
  for (let i = 0; i < Math.min(buffer.byteLength, 8192); i++) {
    const byte = buffer[i];
    if (byte === 0) {
      throw new DocumentParseError(400, 'This file does not look like a valid CSV spreadsheet.');
    }
  }

  const raw = buffer.toString('utf8').replace(/^\uFEFF/, '');
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .slice(0, MAX_CSV_LINES);

  if (lines.length === 0) {
    throw new DocumentParseError(400, 'This CSV file is empty.');
  }

  return lines.join('\n').slice(0, MAX_EXTRACTED_TEXT_CHARS);
}

export async function parseDocxBuffer(buffer: Buffer): Promise<string> {
  // Verify archive bounds before passing to mammoth
  try {
    const zip = await JSZip.loadAsync(buffer);
    if (!zip.file('word/document.xml')) {
      throw new DocumentParseError(400, 'This file is not a valid Word (.docx) document.');
    }
    const docBuf = await zip.file('word/document.xml')!.async('nodebuffer');
    if (docBuf.byteLength > MAX_ZIP_DECOMPRESSED_BYTES) {
      throw new DocumentParseError(400, 'This Word document is too large when unpacked.');
    }
  } catch (err) {
    if (err instanceof DocumentParseError) throw err;
    throw new DocumentParseError(400, 'This Word (.docx) file is damaged or could not be opened.');
  }

  try {
    const result = await mammoth.extractRawText({ buffer });
    const text = (result.value || '').trim();
    if (!text) {
      throw new DocumentParseError(400, 'This Word document has no readable text.');
    }
    return text.slice(0, MAX_EXTRACTED_TEXT_CHARS);
  } catch (err) {
    if (err instanceof DocumentParseError) throw err;
    throw new DocumentParseError(400, 'Could not read text from this Word (.docx) document.');
  }
}

export async function detectOfficeOpenXmlKind(
  buffer: Buffer
): Promise<'xlsx' | 'docx' | null> {
  try {
    const zip = await JSZip.loadAsync(buffer);
    if (zip.file('xl/workbook.xml')) return 'xlsx';
    if (zip.file('word/document.xml')) return 'docx';
    return null;
  } catch {
    return null;
  }
}
