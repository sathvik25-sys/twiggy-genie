// Run with: npm run check:ai  (never prints your key)
import fs from 'node:fs';
import path from 'node:path';
import { PROJECT_ROOT } from './config.js';
import { callLlm, detectLlmConfig } from './services/genie/llmProvider.js';

console.log(`Project folder: ${PROJECT_ROOT}`);
console.log(`.env file found: ${fs.existsSync(path.join(PROJECT_ROOT, '.env')) ? 'yes' : 'NO'}`);
const lookalikes = fs.readdirSync(PROJECT_ROOT).filter((f) => f.includes('env') && f !== '.env');
console.log(`Other env-like files: ${lookalikes.join(', ') || 'none'}`);

const cfg = detectLlmConfig();
if (!cfg) {
  console.log('FAILED: no API key found. Put GEMINI_API_KEY=your-key in a file named exactly .env in the project folder.');
  process.exit(1);
}
console.log(`Provider: ${cfg.provider}, model: ${cfg.model}, key length: ${cfg.apiKey.length}`);

console.log('Contacting the AI, this can take up to two minutes...');
try {
  await callLlm(cfg, [{ role: 'user', content: 'Reply with the word OK.' }], [
    { type: 'function', function: { name: 'noop', description: 'Does nothing', parameters: { type: 'object', properties: {} } } },
  ]);
  console.log(`SUCCESS: the AI is connected (answered by ${cfg.model}).`);
} catch (err) {
  console.log(`FAILED: ${(err as Error).message}`);
  process.exitCode = 1;
}
