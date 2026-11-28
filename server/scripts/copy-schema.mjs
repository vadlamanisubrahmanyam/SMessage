// tsc does not copy .sql files; the server reads schema.sql next to migrate.js at startup.
import { copyFileSync, mkdirSync } from 'node:fs';

mkdirSync('dist', { recursive: true });
copyFileSync('src/schema.sql', 'dist/schema.sql');
