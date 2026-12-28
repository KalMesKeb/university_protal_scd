import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { Parser } from '@asyncapi/parser';

const specs = readdirSync('contracts/openapi').map((f) => `contracts/openapi/${f}`);
execFileSync('npx', ['redocly', 'lint', ...specs], { stdio: 'inherit', shell: process.platform === 'win32' });
const { diagnostics } = await new Parser().parse(readFileSync('contracts/asyncapi.yaml', 'utf8'));
const errors = diagnostics.filter((d) => d.severity === 0);
if (errors.length) { console.error(errors); process.exit(1); }
console.log('asyncapi.yaml is valid');
