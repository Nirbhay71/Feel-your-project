'use server';

// Server Actions — called from a form and from an onClick in the browser.
import { pool } from '../lib/db';

export async function addItem(previous, data) {
  await pool.query('INSERT INTO items (name) VALUES ($1)', [data.get('name')]);
}

export async function removeItem(name) {
  await pool.query('DELETE FROM items WHERE name = $1', [name]);
}
