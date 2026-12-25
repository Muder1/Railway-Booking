import 'dotenv/config';
import { spawnSync } from 'node:child_process';

if (!process.env.TEST_DATABASE_URL) {
  console.error('TEST_DATABASE_URL is not set in backend/.env');
  process.exit(1);
}

const testEnv = {
  ...process.env,
  DATABASE_URL: process.env.TEST_DATABASE_URL,
  BENCHMARK_MODE: 'true',
};

console.log('Syncing Prisma migrations to rail_test...');
const migrate = spawnSync('npx', ['prisma', 'migrate', 'deploy'], {
  env: testEnv,
  stdio: 'inherit',
  shell: true,
});
if (migrate.status !== 0) process.exit(migrate.status ?? 1);

console.log('\nRunning Automated Evidence Suite...\n');
const run = spawnSync('node', ['--test', 'tests/evidence.test.js'], {
  env: testEnv,
  stdio: 'inherit',
  shell: true,
});
process.exit(run.status ?? 1);