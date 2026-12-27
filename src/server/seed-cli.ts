import { getDb, closeDb } from './db.js';
import { seedDatabase } from './seed.js';

const force = process.argv.includes('--force');
const db = getDb();
const res = seedDatabase(db, { force });
console.log(`Seed complete: ${res.restaurants} restaurants, ${res.dishes} dishes (fresh=${res.seeded})`);
closeDb();
