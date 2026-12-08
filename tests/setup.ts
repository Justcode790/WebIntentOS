import { config } from 'dotenv';
config({ path: '.env.local', override: true, quiet: true });

// Tests run against a dedicated database so `npm test` never touches the
// database the dev server and the demo are using.
process.env.MONGODB_DB_NAME = 'intentos_test';
process.env.AI_PROVIDER = 'mock';
