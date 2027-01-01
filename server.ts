import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

let firebaseProjectId = '';
try {
  const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  firebaseProjectId = String(cfg.projectId || '');
} catch {
  firebaseProjectId = process.env.FIREBASE_PROJECT_ID || '';
}

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Cache Google x509 certs for Firebase ID token verification (no IAM needed)
let certCache: { certs: Record<string, string>; expiresAt: number } | null = null;

async function getGoogleCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (certCache && certCache.expiresAt > now) {
    return certCache.certs;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) {
    throw new Error('Could not fetch auth certificates');
  }
  const certs = (await resp.json()) as Record<string, string>;
  const maxAgeMatch = /max-age=(\d+)/i.exec(resp.headers.get('cache-control') || '');
  const ttlMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3600 * 1000;
  certCache = { certs, expiresAt: now + ttlMs };
  return certs;
}

function base64UrlDecode(str: string): Buffer {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

async function verifyFirebaseIdToken(idToken: string): Promise<{ uid: string; email: string } | null> {
  if (!firebaseProjectId) return null;
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;

  try {
    const header = JSON.parse(base64UrlDecode(parts[0]).toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    if (header.alg !== 'RS256' || !header.kid) return null;

    const certs = await getGoogleCerts();
    const cert = certs[header.kid];
    if (!cert) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    const signature = base64UrlDecode(parts[2]);
    const valid = verifier.verify(cert, signature);
    if (!valid) return null;

    const payload = JSON.parse(base64UrlDecode(parts[1]).toString('utf8')) as {
      aud?: string;
      iss?: string;
      exp?: number;
      iat?: number;
      sub?: string;
      email?: string;
      email_verified?: boolean;
    };

    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.aud !== firebaseProjectId) return null;
    if (payload.iss !== `https://securetoken.google.com/${firebaseProjectId}`) return null;
    if (!payload.sub || !payload.exp || payload.exp <= nowSec) return null;
    if (payload.iat && payload.iat > nowSec + 60) return null;
    if (!payload.email_verified) return null;

    return { uid: payload.sub, email: payload.email || '' };
  } catch {
    return null;
  }
}

const EXTRACT_INVOICE_SCHEMA = {
  type: 'object',
  properties: {
    readable: {
      type: 'boolean',
      description: 'True only if the document is legible and is an invoice, bill, or tax receipt.',
    },
    unreadableReason: {
      type: 'string',
      description: 'Brief plain-language reason if readable is false.',
    },
    supplierName: { type: 'string' },
    supplierGstin: { type: 'string', description: '15-character supplier GSTIN if printed, else empty string.' },
    invoiceNumber: { type: 'string' },
    poNumber: { type: 'string', description: 'Purchase order number if printed, else empty string.' },
    invoiceDate: { type: 'string' },
    currencySymbol: { type: 'string', description: 'Currency symbol such as ₹, $, £, or €.' },
    subtotalAmount: { type: 'number', description: 'Taxable subtotal before GST/tax. Use 0 if not listed separately.' },
    taxAmount: { type: 'number', description: 'Total tax (CGST + SGST or IGST) amount. Use 0 if none.' },
    taxRate: { type: 'number', description: 'Effective tax rate percentage (e.g. 18, 12, 5, 28). Use 0 if unknown.' },
    taxLabel: { type: 'string', description: 'Short tax label such as GST (18%).' },
    totalAmount: { type: 'number', description: 'Grand total payable amount.' },
    bankName: { type: 'string', description: 'Supplier bank name if printed, else empty string.' },
    bankAccountNumber: { type: 'string', description: 'Supplier bank account number digits only if printed, else empty string.' },
    bankIfsc: { type: 'string', description: 'Supplier bank IFSC code if printed, else empty string.' },
    lineItems: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          description: { type: 'string' },
          numericQty: { type: 'number' },
          numericRate: { type: 'number' },
          numericAmount: { type: 'number' },
        },
        required: ['description', 'numericQty', 'numericRate', 'numericAmount'],
      },
    },
  },
  required: [
    'readable',
    'supplierName',
    'supplierGstin',
    'invoiceNumber',
    'poNumber',
    'invoiceDate',
    'currencySymbol',
    'subtotalAmount',
    'taxAmount',
    'taxRate',
    'taxLabel',
    'totalAmount',
    'bankName',
    'bankAccountNumber',
    'bankIfsc',
    'lineItems',
  ],
};

function hashBankAccount(raw: string): { last4: string; hash: string } {
  const digits = raw.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (!digits) return { last4: '', hash: '' };
  const last4 = digits.slice(-4);
  const hash = crypto.createHash('sha256').update(digits).digest('hex');
  return { last4, hash };
}

function fmtSimple(n: number, sym: string): string {
  const safe = Number.isFinite(n) ? Math.abs(n) : 0;
  return `${sym}${safe.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '16mb' }));

  app.post('/api/check-invoice', async (req, res) => {
    try {
      // Require authenticated, email-verified Firebase user
      const authHeader = req.headers.authorization || '';
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!token) {
        return res.status(401).json({ error: 'Please sign in with Google to check invoices.' });
      }
      const user = await verifyFirebaseIdToken(token);
      if (!user) {
        return res.status(401).json({ error: 'Your sign-in expired. Please sign in again.' });
      }

      const { imageBase64, mimeType } = req.body ?? {};
      if (!imageBase64 || typeof imageBase64 !== 'string' || !mimeType || typeof mimeType !== 'string') {
        return res.status(400).json({ error: 'Please attach a photo or PDF invoice.' });
      }

      const allowedMime = mimeType.startsWith('image/') || mimeType === 'application/pdf';
      if (!allowedMime) {
        return res.status(400).json({ error: 'Only photo images (JPG, PNG, WebP) and PDF files are supported.' });
      }

      if (!process.env.GEMINI_API_KEY) {
        return res.status(503).json({
          error: 'Invoice reading is not available right now. Check GEMINI_API_KEY in Settings > Secrets.',
        });
      }

      const cleanedBase64 = imageBase64.replace(/^data:[^;]+;base64,/, '');
      if (cleanedBase64.length > 15 * 1024 * 1024) {
        return res.status(413).json({ error: 'That file is too large. Please upload a file under 10 MB.' });
      }

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction:
          'You are an invoice data extractor for BillCheck. Read the uploaded image or PDF carefully. ' +
          'If the image is blurry, dark, cut off, blank, or NOT an invoice/bill/tax receipt, set readable=false and give a short plain reason. ' +
          'Otherwise set readable=true and extract EVERY printed figure faithfully WITHOUT correcting math errors (so downstream verification can catch mistakes!). ' +
          'Copy the supplier name, supplier GSTIN (15 chars if printed), invoice number, PO number, date, currency symbol (default ₹ for INR), subtotal before tax, total tax amount (CGST+SGST or IGST), effective tax rate, grand total payable, bank details (bank name, account number, IFSC), and line items (description, numericQty, numericRate, numericAmount). ' +
          'Never invent missing fields — return empty string or 0 when absent.',
        input: [
          {
            type: mimeType === 'application/pdf' ? 'document' : 'image',
            mime_type: mimeType,
            data: cleanedBase64,
          },
          {
            type: 'text',
            text: 'Extract all invoice fields faithfully as structured JSON.',
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: EXTRACT_INVOICE_SCHEMA,
        },
      });

      const raw = interaction.output_text?.trim();
      if (!raw) {
        return res.status(502).json({ error: 'Could not read the invoice response. Please try again.' });
      }

      const parsed = JSON.parse(raw);
      if (!parsed.readable) {
        return res.json({
          readable: false,
          unreadableReason: String(parsed.unreadableReason || ''),
        });
      }

      const sym = String(parsed.currencySymbol || '₹').slice(0, 8);
      const bankInfo = hashBankAccount(String(parsed.bankAccountNumber || ''));
      const rawItems = Array.isArray(parsed.lineItems) ? parsed.lineItems.slice(0, 50) : [];

      return res.json({
        readable: true,
        supplierName: String(parsed.supplierName || 'Unknown supplier').slice(0, 160),
        supplierGstin: String(parsed.supplierGstin || '').trim().toUpperCase().slice(0, 15),
        invoiceNumber: String(parsed.invoiceNumber || '').slice(0, 80),
        poNumber: String(parsed.poNumber || '').slice(0, 64),
        invoiceDate: String(parsed.invoiceDate || '').slice(0, 40),
        currencySymbol: sym,
        subtotalAmount: Math.max(0, Number(parsed.subtotalAmount) || 0),
        taxAmount: Math.max(0, Number(parsed.taxAmount) || 0),
        taxRate: Math.max(0, Math.min(50, Number(parsed.taxRate) || 0)),
        taxLabel: String(parsed.taxLabel || (parsed.taxRate ? `GST (${parsed.taxRate}%)` : 'GST')).slice(0, 40),
        totalAmount: Math.max(0, Number(parsed.totalAmount) || 0),
        bankName: String(parsed.bankName || '').slice(0, 100),
        bankAccountLast4: bankInfo.last4,
        bankAccountHash: bankInfo.hash,
        bankIfsc: String(parsed.bankIfsc || '').trim().toUpperCase().slice(0, 16),
        lineItems: rawItems.map((item: Record<string, unknown>) => {
          const qty = Math.max(0, Number(item.numericQty) || 0);
          const rate = Math.max(0, Number(item.numericRate) || 0);
          const amount = Math.max(0, Number(item.numericAmount) || 0);
          return {
            description: String(item.description || 'Item').slice(0, 200),
            qty: qty ? String(qty) : '-',
            rate: rate ? fmtSimple(rate, sym) : '-',
            amount: amount ? fmtSimple(amount, sym) : '-',
            numericQty: qty,
            numericRate: rate,
            numericAmount: amount,
          };
        }),
      });
    } catch (err: unknown) {
      const errorObj = err as { status?: number; message?: string };
      console.error('Error extracting invoice:', errorObj?.message || err);
      const status =
        typeof errorObj?.status === 'number' && errorObj.status >= 400 && errorObj.status < 600
          ? errorObj.status
          : 500;
      return res.status(status).json({
        error: 'Something went wrong while reading the invoice. Please try again.',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`BillCheck server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
