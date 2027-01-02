import crypto from 'crypto';
import { initializeApp, cert, getApps, type App, type ServiceAccount } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

export class MissingServerSecretError extends Error {
  statusCode = 503;
  secretName: string;

  constructor(secretName: string, message: string) {
    super(message);
    this.name = 'MissingServerSecretError';
    this.secretName = secretName;
  }
}

let cachedApp: App | null = null;
let cachedDb: Firestore | null = null;

export function getMissingServerSecrets(): string[] {
  const missing: string[] = [];
  if (!process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim()) {
    missing.push('FIREBASE_SERVICE_ACCOUNT_JSON');
  }
  if (!process.env.BANK_HMAC_SECRET?.trim()) {
    missing.push('BANK_HMAC_SECRET');
  }
  return missing;
}

export function assertCoreSecretsConfigured(): void {
  const missing = getMissingServerSecrets();
  if (missing.length > 0) {
    throw new MissingServerSecretError(
      missing[0],
      `Server configuration is incomplete. Missing required secret${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}. Set them in your server environment before using BillCheck.`
    );
  }
}

export function getAdminApp(): App {
  if (cachedApp) return cachedApp;

  const existing = getApps();
  if (existing.length > 0) {
    cachedApp = existing[0];
    return cachedApp;
  }

  const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (!serviceAccountJson) {
    throw new MissingServerSecretError(
      'FIREBASE_SERVICE_ACCOUNT_JSON',
      'Server database access is not configured. Set FIREBASE_SERVICE_ACCOUNT_JSON in server secrets.'
    );
  }

  let parsed: ServiceAccount & Record<string, unknown>;
  try {
    parsed = JSON.parse(serviceAccountJson) as ServiceAccount & Record<string, unknown>;
  } catch {
    throw new MissingServerSecretError(
      'FIREBASE_SERVICE_ACCOUNT_JSON',
      'FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON. Paste the full Firebase service account key JSON.'
    );
  }

  if (!parsed || typeof parsed !== 'object' || !('project_id' in parsed || 'projectId' in parsed)) {
    throw new MissingServerSecretError(
      'FIREBASE_SERVICE_ACCOUNT_JSON',
      'FIREBASE_SERVICE_ACCOUNT_JSON is missing project credentials. Paste a valid Firebase service account key JSON.'
    );
  }

  if (typeof parsed.private_key === 'string' && parsed.private_key.includes('\\n')) {
    parsed.private_key = parsed.private_key.replace(/\\n/g, '\n');
  }
  if (typeof parsed.privateKey === 'string' && parsed.privateKey.includes('\\n')) {
    parsed.privateKey = parsed.privateKey.replace(/\\n/g, '\n');
  }

  const projectId = String(parsed.project_id || parsed.projectId || '').trim();
  cachedApp = initializeApp({
    credential: cert(parsed),
    ...(projectId ? { projectId } : {}),
  });
  return cachedApp;
}

export function getAdminDb(): Firestore {
  if (cachedDb) return cachedDb;
  const app = getAdminApp();
  const explicitDbId = process.env.FIRESTORE_DATABASE_ID?.trim();
  // Default Firestore database on billcheck-64bf9 unless explicitly overridden
  cachedDb =
    explicitDbId && explicitDbId !== '(default)'
      ? getFirestore(app, explicitDbId)
      : getFirestore(app);
  return cachedDb;
}

export function getAdminAuth(): Auth {
  return getAuth(getAdminApp());
}

export interface VerifiedUser {
  uid: string;
  email: string;
  name: string;
}

export async function verifyBearerUser(authHeader: string | undefined): Promise<VerifiedUser> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new Error('UNAUTHORIZED');
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    throw new Error('UNAUTHORIZED');
  }

  const adminAuth = getAdminAuth();
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    if (decoded.email && decoded.email_verified === false) {
      throw new Error('EMAIL_UNVERIFIED');
    }
    return {
      uid: decoded.uid,
      email: (decoded.email || '').toLowerCase(),
      name: decoded.name || decoded.email?.split('@')[0] || 'User',
    };
  } catch (err) {
    if (err instanceof MissingServerSecretError) throw err;
    if (err instanceof Error && err.message === 'EMAIL_UNVERIFIED') throw err;
    throw new Error('UNAUTHORIZED');
  }
}

export function hmacBankAccount(rawAccount: string): { last4: string; hmac: string } {
  const secret = process.env.BANK_HMAC_SECRET?.trim();
  if (!secret) {
    throw new MissingServerSecretError(
      'BANK_HMAC_SECRET',
      'Bank account hashing is not configured. Set BANK_HMAC_SECRET in server secrets.'
    );
  }
  const normalized = (rawAccount || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (!normalized) {
    return { last4: '', hmac: '' };
  }
  const hmac = crypto.createHmac('sha256', secret).update(normalized).digest('hex');
  return {
    last4: normalized.slice(-4),
    hmac,
  };
}
