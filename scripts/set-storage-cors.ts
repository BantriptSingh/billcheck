import fs from 'fs';
import path from 'path';
import { applicationDefault, cert, getApps, initializeApp } from 'firebase-admin/app';
import { getStorage } from 'firebase-admin/storage';
import firebaseConfig from '../firebase-applet-config.json' with { type: 'json' };

async function main() {
  if (!getApps().length) {
    const rawSa = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
    const credential = rawSa ? cert(JSON.parse(rawSa)) : applicationDefault();
    initializeApp({
      credential,
      projectId: process.env.FIREBASE_PROJECT_ID || firebaseConfig.projectId,
      storageBucket: process.env.FIREBASE_STORAGE_BUCKET || firebaseConfig.storageBucket,
    });
  }
  const corsPath = path.resolve(process.cwd(), 'storage-cors.json');
  const corsConfig = JSON.parse(fs.readFileSync(corsPath, 'utf8'));
  const bucketName = process.env.FIREBASE_STORAGE_BUCKET || firebaseConfig.storageBucket;
  const bucket = bucketName ? getStorage().bucket(bucketName) : getStorage().bucket();
  await bucket.setCorsConfiguration(corsConfig);
  console.log(`CORS configuration applied to bucket: ${bucket.name}`);
}

main().catch((err) => {
  console.error('Failed to apply bucket CORS:', err instanceof Error ? err.message : 'UnknownError');
  process.exit(1);
});
