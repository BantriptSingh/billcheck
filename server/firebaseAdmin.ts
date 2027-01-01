import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

interface AppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
}

function readAppletConfig(): AppletConfig {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    return JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as AppletConfig;
  } catch {
    return {};
  }
}

const appletCfg = readAppletConfig();

export const FIREBASE_PROJECT_ID =
  process.env.FIREBASE_PROJECT_ID || appletCfg.projectId || '';

let cachedApp: App | null = null;

/**
 * Initialize Firebase Admin with projectId ONLY for stateless Firebase ID token verification.
 * verifyIdToken(token, false) uses Google public JWKS keys and requires no IAM permissions,
 * so it works on both Starter Tier and user-owned Firebase projects.
 */
export function getTokenVerifierApp(): App {
  if (cachedApp) return cachedApp;
  if (getApps().length > 0) {
    cachedApp = getApp();
    return cachedApp;
  }
  if (!FIREBASE_PROJECT_ID || FIREBASE_PROJECT_ID === 'remixed-project-id') {
    throw new Error('FIREBASE_PROJECT_ID_MISSING');
  }
  cachedApp = initializeApp({ projectId: FIREBASE_PROJECT_ID });
  return cachedApp;
}

export interface AuthenticatedCaller {
  uid: string;
  email: string;
  displayName: string;
}

export async function verifyBearerUser(
  authHeader: string | undefined
): Promise<AuthenticatedCaller | null> {
  const raw = String(authHeader || '');
  const token = raw.startsWith('Bearer ') ? raw.slice(7).trim() : '';
  if (!token) return null;

  try {
    const decoded = await getAuth(getTokenVerifierApp()).verifyIdToken(token, false);
    if (!decoded.uid || !decoded.email || decoded.email_verified !== true) {
      return null;
    }
    return {
      uid: decoded.uid,
      email: decoded.email.toLowerCase(),
      displayName: String(decoded.name || decoded.email.split('@')[0] || 'User').slice(0, 120),
    };
  } catch {
    return null;
  }
}

/**
 * Compute a keyed HMAC-SHA256 hash and last 4 characters of a bank account number.
 * Raw bank account numbers are never returned to Firestore.
 */
export function hmacBankAccount(rawAccount: string): { last4: string; hmac: string } {
  const digits = String(rawAccount || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (!digits) return { last4: '', hmac: '' };

  const secret =
    process.env.BANK_HMAC_SECRET?.trim() ||
    (FIREBASE_PROJECT_ID ? `billcheck-hmac:${FIREBASE_PROJECT_ID}` : '');
  if (!secret) {
    throw new Error('BANK_HMAC_SECRET_MISSING');
  }

  const last4 = digits.slice(-4);
  const hmac = crypto.createHmac('sha256', secret).update(digits).digest('hex');
  return { last4, hmac };
}
