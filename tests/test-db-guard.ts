import fs from 'fs';
import path from 'path';

export interface TestDbConfig {
  projectId: string;
  databaseId: string;
  emulatorHost?: string;
}

export function getIsolatedTestDbConfig(): TestDbConfig {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const liveCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as {
    projectId: string;
    firestoreDatabaseId?: string;
  };

  const liveDbId = liveCfg.firestoreDatabaseId || '(default)';
  const testDbId = process.env.TEST_FIRESTORE_DATABASE_ID || 'billcheck-test';
  const testProjectId = process.env.TEST_FIREBASE_PROJECT_ID || 'billcheck-test-local';
  const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;

  if (testProjectId === liveCfg.projectId && testDbId === liveDbId) {
    throw new Error(
      `SAFETY BLOCK: Test project "${testProjectId}" and database "${testDbId}" match the live Firestore database. Refusing to run tests.`
    );
  }

  return {
    projectId: testProjectId,
    databaseId: testDbId,
    emulatorHost,
  };
}
