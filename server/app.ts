import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { FileValidationError, validateInvoiceBuffer } from './fileValidation.js';
import {
  hmacBankAccount,
  verifyBearerUser,
  type AuthenticatedCaller,
} from './firebaseAdmin.js';
import { extractInvoiceWithGemini } from './geminiExtractor.js';
import { HttpGuardError } from './guards.js';

interface AuthedRequest extends Request {
  caller?: AuthenticatedCaller;
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const caller = await verifyBearerUser(req.headers.authorization);
  if (!caller) {
    res.status(401).json({ error: 'Please sign in with Google to continue.' });
    return;
  }
  req.caller = caller;
  next();
}

function handleError(res: Response, err: unknown): void {
  if (err instanceof FileValidationError || err instanceof HttpGuardError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  const msg = err instanceof Error ? err.message : '';
  if (msg === 'GEMINI_API_KEY_MISSING') {
    res.status(503).json({
      error: 'Invoice reading is not configured yet. Set GEMINI_API_KEY on the server.',
    });
    return;
  }
  if (msg === 'BANK_HMAC_SECRET_MISSING') {
    res.status(503).json({ error: 'Server secret BANK_HMAC_SECRET is not configured yet.' });
    return;
  }
  console.error('API error:', err instanceof Error ? err.name : 'UnknownError');
  res.status(500).json({ error: 'The server could not finish this request. Please try again.' });
}

export function createApiApp(): express.Express {
  const app = express();

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    })
  );
  // Allow up to 16 MB JSON payload so a 10 MB base64-encoded photo/PDF can be validated & read
  app.use(express.json({ limit: '16mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  /**
   * Validate an uploaded photo or PDF (magic bytes, <= 10 MB, <= 5 PDF pages),
   * extract structured invoice fields with Gemini on the server, and replace any
   * raw bank account number with last 4 digits + keyed HMAC before returning.
   */
  app.post('/api/invoices/extract', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const rawBase64 = String(req.body?.fileBase64 || '').trim();
      if (!rawBase64) {
        res.status(400).json({ error: 'Please select a photo or PDF invoice first.' });
        return;
      }

      const cleanedBase64 = rawBase64.includes(',')
        ? rawBase64.slice(rawBase64.indexOf(',') + 1)
        : rawBase64;

      const buffer = Buffer.from(cleanedBase64, 'base64');
      const validated = await validateInvoiceBuffer(buffer);
      const extracted = await extractInvoiceWithGemini(buffer, validated.mimeType);

      if (!extracted.readable) {
        res.json({
          readable: false,
          reason:
            extracted.unreadableReason ||
            'The photo or PDF could not be read clearly. Please try a clearer copy.',
          validated,
        });
        return;
      }

      const { last4: bankAccountLast4, hmac: bankAccountHmac } = hmacBankAccount(
        extracted.bankAccountNumber
      );

      const { bankAccountNumber: _strippedRawAccount, ...safeExtracted } = extracted;
      void _strippedRawAccount;

      res.json({
        readable: true,
        extracted: {
          ...safeExtracted,
          bankAccountLast4,
          bankAccountHmac,
        },
        validated,
      });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/bank/hmac', requireAuth, (req: AuthedRequest, res: Response) => {
    try {
      const rawAccount = String(req.body?.accountNumber || '').trim();
      if (!rawAccount) {
        res.status(400).json({ error: 'Account number is required.' });
        return;
      }
      res.json(hmacBankAccount(rawAccount));
    } catch (err) {
      handleError(res, err);
    }
  });

  // Catch-all for unknown /api routes so deep paths return JSON 404 (never HTML)
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  return app;
}
