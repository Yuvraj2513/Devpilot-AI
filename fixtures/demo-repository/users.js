import { db } from './db.js';

export async function getUser(id) {
  const query = `SELECT * FROM users WHERE id = ${id}`;
  return db.query(query);
}

export async function listUsers() {
  return db.query('SELECT id, name FROM users');
}
