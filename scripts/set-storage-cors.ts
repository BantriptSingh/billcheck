import fs from 'fs';
import path from 'path';
import { getAdminStorage, STORAGE_BUCKET } from '../server/firebaseAdmin.js';

async function main() {
  const corsPath = path.resolve(process.cwd(), 'storage-cors.json');
  const corsConfig = JSON.parse(fs.readFileSync(corsPath, 'utf8'));
  const bucket = STORAGE_BUCKET ? getAdminStorage().bucket(STORAGE_BUCKET) : getAdminStorage().bucket();
  await bucket.setCorsConfiguration(corsConfig);
  console.log(`CORS configuration applied to bucket: ${bucket.name}`);
}

main().catch((err) => {
  console.error('Failed to apply bucket CORS:', err instanceof Error ? err.message : 'UnknownError');
  process.exit(1);
});
