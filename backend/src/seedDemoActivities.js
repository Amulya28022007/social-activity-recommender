import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import demoEvents, { seedDemoActivities } from './seedActivities.js';
import { models } from './models.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(here, '..');
const dataPath = path.join(backendDir, 'data', 'db.json');

async function loadEnvironment() {
  try {
    const contents = await readFile(path.join(backendDir, '.env'), 'utf8');
    for (const line of contents.split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
    }
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
}

async function seedJson() {
  let db = { users: [], activities: [], searches: [], activityRegistrations: [], interactions: [], sentNotifications: [], emailEvents: [], revokedTokens: [] };
  try { db = { ...db, ...JSON.parse(await readFile(dataPath, 'utf8')) }; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const result = seedDemoActivities(db);
  if (result.inserted.length || result.repaired.length) {
    await mkdir(path.dirname(dataPath), { recursive: true });
    const temp = `${dataPath}.${process.pid}.tmp`;
    await writeFile(temp, JSON.stringify(db, null, 2), { mode: 0o600 });
    await rename(temp, dataPath);
  }
  return result;
}

async function seedMongo(uri) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 8000 });
  await models.Activity.init();
  const inserted = [];
  const repaired = [];
  for (const demo of demoEvents) {
    let existing = await models.Activity.findOne({ id: demo.id }).lean();
    if (!existing) {
      try { await models.Activity.create(demo); inserted.push(demo.id); }
      catch (error) {
        if (error.code !== 11000) throw error;
      }
      continue;
    }
    if (existing.sample !== true) continue;
    const updates = {};
    for (const field of ['venue', 'address', 'endsAt', 'timeZone']) {
      if (existing[field] === undefined || existing[field] === null || existing[field] === '') updates[field] = demo[field];
    }
    const validCoordinatePair = Number.isFinite(existing.latitude) && existing.latitude >= -90 && existing.latitude <= 90
      && Number.isFinite(existing.longitude) && existing.longitude >= -180 && existing.longitude <= 180;
    if (!validCoordinatePair) {
      updates.latitude = demo.latitude;
      updates.longitude = demo.longitude;
      updates.coordinatesApproximate = true;
    } else if (existing.coordinatesApproximate === undefined) {
      updates.coordinatesApproximate = true;
    }
    if (Object.keys(updates).length) {
      await models.Activity.updateOne({ id: demo.id, sample: true }, { $set: updates });
      repaired.push(demo.id);
    }
  }
  return { inserted, repaired };
}

await loadEnvironment();
try {
  const result = process.env.MONGODB_URI ? await seedMongo(process.env.MONGODB_URI) : await seedJson();
  console.log(`Demo activity seed complete: ${result.inserted.length} added, ${result.repaired.length} demo entries repaired.`);
} finally {
  if (mongoose.connection.readyState) await mongoose.disconnect();
}
