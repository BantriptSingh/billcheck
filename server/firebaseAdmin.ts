import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { cert, getApp, getApps, initializeApp, applicationDefault, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';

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
export const FIRESTORE_DATABASE_ID =
  process.env.FIRESTORE_DATABASE_ID || appletCfg.firestoreDatabaseId || '(default)';
export const STORAGE_BUCKET =
  process.env.FIREBASE_STORAGE_BUCKET || appletCfg.storageBucket || '';

let cachedApp: App | null = null;

export function getAdminApp(): App {
  if (cachedApp) return cachedApp;
  if (getApps().length > 0) {
    cachedApp = getApp();
    return cachedApp;
  }

  const rawServiceAccount = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (rawServiceAccount) {
    const parsed = JSON.parse(rawServiceAccount) as Record<string, string>;
    cachedApp = initializeApp({
      credential: cert(parsed),
      projectId: parsed.project_id || FIREBASE_PROJECT_ID || undefined,
      storageBucket: STORAGE_BUCKET || undefined,
    });
    return cachedApp;
  }

  cachedApp = initializeApp({
    credential: applicationDefault(),
    projectId: FIREBASE_PROJECT_ID || undefined,
    storageBucket: STORAGE_BUCKET || undefined,
  });
  return cachedApp;
}

export function getAdminDb() {
  const app = getAdminApp();
  if (FIRESTORE_DATABASE_ID && FIRESTORE_DATABASE_ID !== '(default)') {
    return getFirestore(app, FIRESTORE_DATABASE_ID);
  }
  return getFirestore(app);
}

export function getAdminAuth() {
  return getAuth(getAdminApp());
}

export function getAdminStorage() {
  return getStorage(getAdminApp());
}

export interface AuthenticatedCaller {
  uid: string;
  email: string;
  displayName: string;
}

export async function verifyBearerUser(authHeader: string | undefined): Promise<AuthenticatedCaller | null> {
  const raw = String(authHeader || '');
  const token = raw.startsWith('Bearer ') ? raw.slice(7).trim() : '';
  if (!token) return null;

  try {
    const decoded = await getAdminAuth().verifyIdToken(token, false);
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

export function hmacBankAccount(rawAccount: string): { last4: string; hmac: string } {
  const digits = String(rawAccount || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (!digits) return { last4: '', hmac: '' };

  const secret = process.env.BANK_HMAC_SECRET?.trim();
  if (!secret) {
    throw new Error('BANK_HMAC_SECRET_MISSING');
  }

  const last4 = digits.slice(-4);
  const hmac = crypto.createHmac('sha256', secret).update(digits).digest('hex');
  return { last4, hmac };
}
