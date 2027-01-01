import { fileURLToPath } from 'node:url';
import { withFeel } from '@feel-dev/next';
import { databaseUrl } from './lib/database-url.js';

const workspaceRoot = fileURLToPath(new URL('..', import.meta.url));

export default withFeel(
  { agentRules: false, turbopack: { root: workspaceRoot } },
  { database: databaseUrl(), projectRoot: '.' },
);
