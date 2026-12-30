import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { MongoClient } from "mongodb";
const match = (x, f) => Object.entries(f).every(([k, v]) => x[k] === v);
export class LocalStore {
  constructor(file) {
    this.file = file;
    this.data = {};
    this.chain = Promise.resolve();
  }
  async init() {
    if (!this.file) return;
    try {
      this.data = JSON.parse(await fs.readFile(this.file, "utf8"));
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
  }
  async mutate(fn) {
    const work = this.chain.then(async () => {
      const next = structuredClone(this.data);
      const result = fn(next);
      if (this.file) {
        await fs.mkdir(path.dirname(this.file), { recursive: true });
        await fs.writeFile(this.file + ".tmp", JSON.stringify(next), {
          mode: 0o600,
        });
        await fs.rename(this.file + ".tmp", this.file);
      }
      this.data = next;
      return structuredClone(result);
    });
    this.chain = work.catch(() => {});
    return work;
  }
  async list(c, f = {}) {
    await this.chain;
    return structuredClone((this.data[c] || []).filter((x) => match(x, f)));
  }
  async get(c, f) {
    return (await this.list(c, f))[0] || null;
  }
  async insert(c, x) {
    return this.mutate((d) => {
      d[c] ??= [];
      if (
        c === "githubLinks" &&
        d[c].some(
          (u) =>
            u.clientId === x.clientId &&
            (u.ownerId === x.ownerId || u.githubId === x.githubId),
        )
      )
        throw Object.assign(Error("GitHub identity already linked"), {
          code: 11000,
        });
      if (c === "users" && d[c].some((u) => u.email === x.email))
        throw Object.assign(Error("Email already registered"), { code: 11000 });
      if (
        c === "repositories" &&
        d[c].some((u) => u.ownerId === x.ownerId && u.sourceUrl === x.sourceUrl)
      )
        throw Object.assign(Error("Repository already imported"), {
          code: 11000,
        });
      const item = {
        id: randomUUID(),
        createdAt: new Date().toISOString(),
        ...x,
      };
      d[c].push(item);
      return item;
    });
  }
  async update(c, f, patch) {
    return this.mutate((d) => {
      const i = (d[c] || []).findIndex((x) => match(x, f));
      if (i < 0) return null;
      Object.assign(d[c][i], patch);
      return d[c][i];
    });
  }
  async remove(c, f) {
    return this.mutate((d) => {
      const a = d[c] || [];
      d[c] = a.filter((x) => !match(x, f));
      return a.length - d[c].length;
    });
  }
  async close() {}
}
export class MongoStore {
  constructor(url, db) {
    this.client = new MongoClient(url);
    this.name = db;
  }
  async init() {
    await this.client.connect();
    const links = this.client.db(this.name).collection("githubLinks");
    await links.createIndex({ clientId: 1, ownerId: 1 }, { unique: true });
    await links.createIndex({ clientId: 1, githubId: 1 }, { unique: true });
    this.db = this.client.db(this.name);
    await this.db
      .collection("users")
      .createIndex({ email: 1 }, { unique: true });
    await this.db
      .collection("repositories")
      .createIndex({ ownerId: 1, sourceUrl: 1 }, { unique: true });
    for (const c of [
      "users",
      "sessions",
      "repositories",
      "files",
      "jobs",
      "reviews",
      "findings",
      "conversations",
      "messages",
      "proposals",
    ])
      await this.db.collection(c).createIndex({ id: 1 }, { unique: true });
    for (const c of [
      "repositories",
      "files",
      "jobs",
      "reviews",
      "findings",
      "conversations",
      "messages",
      "proposals",
    ])
      await this.db.collection(c).createIndex({ ownerId: 1, repoId: 1 });
    await this.db.collection("sessions").createIndex({ userId: 1 });
  }
  async list(c, f = {}) {
    return this.db
      .collection(c)
      .find(f, { projection: { _id: 0 } })
      .toArray();
  }
  async get(c, f) {
    return this.db.collection(c).findOne(f, { projection: { _id: 0 } });
  }
  async insert(c, x) {
    const item = {
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      ...x,
    };
    await this.db.collection(c).insertOne({ ...item });
    return item;
  }
  async update(c, f, patch) {
    return this.db
      .collection(c)
      .findOneAndUpdate(
        f,
        { $set: patch },
        { returnDocument: "after", projection: { _id: 0 } },
      );
  }
  async remove(c, f) {
    return (await this.db.collection(c).deleteMany(f)).deletedCount;
  }
  async close() {
    await this.client.close();
  }
}
export async function createStore(cfg) {
  const s = cfg.mongo
    ? new MongoStore(cfg.mongo, cfg.db)
    : new LocalStore(cfg.dataPath);
  await s.init();
  return s;
}
