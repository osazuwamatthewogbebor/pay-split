import fs from 'node:fs';
import { buildOpenApiDocument } from '../http/openapi/registry.js';

const doc = buildOpenApiDocument(process.env['APP_BASE_URL'] ?? 'http://localhost:4000');
fs.writeFileSync('openapi.json', JSON.stringify(doc, null, 2), 'utf8');
console.log('Exported openapi.json');
