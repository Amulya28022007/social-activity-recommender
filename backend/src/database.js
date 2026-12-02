import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import mongoose from 'mongoose';
import { models } from './models.js';

const emptyDatabase = () => ({
  users: [], activities: [], searches: [], activityRegistrations: [], interactions: [],
  sentNotifications: [], emailEvents: [], revokedTokens: [],
});

function cleanDocument(document) {
  const { _id, __v, ...value } = document;
  return value;
}

export function createDatabaseStore({ dataPath }) {
  let mode = 'json';
  let cachedDb;
  let loading;
  let writeQueue = Promise.resolve();

  async function readJson() {
    try {
      const parsed = JSON.parse(await readFile(dataPath, 'utf8'));
      return { ...emptyDatabase(), ...parsed };
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return emptyDatabase();
    }
  }

  async function loadMongo() {
    const [users, activities, searches, activityRegistrations, interactions, emailEvents, sentNotifications, revokedTokens] = await Promise.all([
      models.User.find({}).select('+passwordHash +otpState +passwordResetOtp +activityRegistrationOtp').lean(),
      models.Activity.find({}).lean(),
      models.SearchHistory.find({}).lean(),
      models.ActivityRegistration.find({}).lean(),
      models.ActivityInteraction.find({}).lean(),
      models.EmailEvent.find({}).lean(),
      models.SentNotification.find({}).lean(),
      models.RevokedToken.find({}).lean(),
    ]);
    return {
      users: users.map(cleanDocument), activities: activities.map(cleanDocument),
      searches: searches.map(cleanDocument), activityRegistrations: activityRegistrations.map(cleanDocument),
      interactions: interactions.map(cleanDocument), emailEvents: emailEvents.map(cleanDocument),
      sentNotifications: sentNotifications.map((item) => item.key),
      revokedTokens: revokedTokens.map(cleanDocument),
    };
  }

  async function syncCollection(Model, documents, key = 'id') {
    const rows = documents.map((document) => {
      const value = { ...document };
      delete value._id;
      delete value.__v;
      return value;
    });
    if (rows.length) {
      await Model.bulkWrite(rows.map((row) => ({
        updateOne: { filter: { [key]: row[key] }, update: { $set: row }, upsert: true },
      })), { ordered: false });
    }
    await Model.deleteMany(rows.length ? { [key]: { $nin: rows.map((row) => row[key]) } } : {});
  }

  async function saveMongo(db) {
    await Promise.all([
      syncCollection(models.User, db.users),
      syncCollection(models.Activity, db.activities),
      syncCollection(models.SearchHistory, db.searches),
      syncCollection(models.ActivityRegistration, db.activityRegistrations),
      syncCollection(models.ActivityInteraction, db.interactions),
      syncCollection(models.EmailEvent, db.emailEvents, 'key'),
      syncCollection(models.SentNotification, db.sentNotifications.map((key) => ({ key })), 'key'),
      syncCollection(models.RevokedToken, db.revokedTokens, 'jti'),
    ]);
  }

  async function connect() {
    const uri = process.env.MONGODB_URI;
    if (!uri) {
      console.info('MongoDB URI is not configured; using the local JSON database.');
      return { mode };
    }
    try {
      await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000, maxPoolSize: 10 });
      mode = 'mongodb';
      await Promise.all(Object.values(models).map((Model) => Model.init()));
      const documentCount = await Promise.all(Object.values(models).map((Model) => Model.estimatedDocumentCount()));
      if (documentCount.every((count) => count === 0)) {
        const legacy = await readJson();
        if (legacy.users.length || legacy.activities.length || legacy.searches.length) await saveMongo(legacy);
      }
      console.info('MongoDB connected.');
      return { mode };
    } catch (error) {
      try { await mongoose.disconnect(); } catch { /* Ignore cleanup failure. */ }
      if (process.env.MONGODB_REQUIRED === 'true') throw error;
      console.error(`MongoDB unavailable (${error.code || error.name || 'CONNECTION_FAILED'}); using the local JSON database.`);
      mode = 'json';
      return { mode };
    }
  }

  async function loadDb() {
    if (cachedDb) return cachedDb;
    if (!loading) loading = mode === 'mongodb' ? loadMongo() : readJson();
    cachedDb = await loading;
    return cachedDb;
  }

  function saveDb(db) {
    cachedDb = db;
    writeQueue = writeQueue.catch(() => {}).then(async () => {
      if (mode === 'mongodb') {
        await saveMongo(db);
        return;
      }
      await mkdir(path.dirname(dataPath), { recursive: true });
      const tempPath = `${dataPath}.${process.pid}.tmp`;
      await writeFile(tempPath, JSON.stringify(db, null, 2), { mode: 0o600 });
      await rename(tempPath, dataPath);
    });
    return writeQueue;
  }

  return { connect, loadDb, saveDb, get mode() { return mode; } };
}
