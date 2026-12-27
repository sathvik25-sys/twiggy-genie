import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
function findProjectRoot(): string {
  const candidates = [
    path.resolve(__dirname, '../..'),     // tsx src/server/config.ts
    path.resolve(__dirname, '../../..'),  // node dist/server/server/config.js
    process.cwd(),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'package.json'))) return dir;
  }
  return process.cwd();
}
export const PROJECT_ROOT = findProjectRoot();

// Load .env (Node does not do this on its own). Variables already set in the shell win.
const envFile = path.join(PROJECT_ROOT, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

export const CITY_CENTERS: Record<string, { lat: number; lng: number; defaultAddress: string }> = {
  Bengaluru: { lat: 12.968, lng: 77.5871, defaultAddress: '42 Indiranagar 100 Feet Rd, Bengaluru' },
  Mumbai: { lat: 19.059, lng: 72.8782, defaultAddress: '18 Bandra West, Linking Rd, Mumbai' },
  Delhi: { lat: 28.6225, lng: 77.2146, defaultAddress: '12 Connaught Place, Inner Circle, Delhi' },
  Hyderabad: { lat: 17.3892, lng: 78.4804, defaultAddress: '24 Jubilee Hills, Road No 36, Hyderabad' },
  Pune: { lat: 18.5116, lng: 73.8745, defaultAddress: '7 Koregaon Park, Lane 6, Pune' },
  Chennai: { lat: 13.0689, lng: 80.2747, defaultAddress: '15 T. Nagar, Usman Rd, Chennai' },
};

export const SUPPORTED_CITIES = Object.keys(CITY_CENTERS);

export const config = {
  port: Number(process.env.PORT ?? 4000),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  dbPath: process.env.DB_PATH
    ? path.resolve(process.env.DB_PATH)
    : path.join(PROJECT_ROOT, 'data', 'twiggy.sqlite'),
  datasetDir: path.join(PROJECT_ROOT, 'data', 'raw', 'twiggy_genie_v1'),
  clientDistDir: path.join(PROJECT_ROOT, 'dist', 'client'),
  orderSimIntervalMs: Number(process.env.ORDER_SIM_INTERVAL_MS ?? 12000),
  confirmationTtlMs: Number(process.env.CONFIRMATION_TTL_MS ?? 5 * 60 * 1000),
  highValueThreshold: Number(process.env.HIGH_VALUE_THRESHOLD ?? 2000),
  defaultDeliveryFee: 29,
  freeDeliveryAbove: 499,
  taxRate: 0.05,
  tokenTtlMs: 30 * 24 * 60 * 60 * 1000,
  evalTokenTtlMs: 24 * 60 * 60 * 1000,
  maxAgentSteps: 12,
};

export function resolveCity(raw?: string): string {
  if (!raw) return 'Bengaluru';
  const normalized = raw.trim().toLowerCase();
  const aliases: Record<string, string> = {
    bangalore: 'Bengaluru',
    blr: 'Bengaluru',
    bengaluru: 'Bengaluru',
    mumbai: 'Mumbai',
    bombay: 'Mumbai',
    bom: 'Mumbai',
    delhi: 'Delhi',
    'new delhi': 'Delhi',
    ncr: 'Delhi',
    del: 'Delhi',
    hyderabad: 'Hyderabad',
    hyd: 'Hyderabad',
    pune: 'Pune',
    pnq: 'Pune',
    chennai: 'Chennai',
    madras: 'Chennai',
    maa: 'Chennai',
  };
  return aliases[normalized] ?? SUPPORTED_CITIES.find((c) => c.toLowerCase() === normalized) ?? 'Bengaluru';
}
