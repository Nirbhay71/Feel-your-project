'use server';

import { db } from '../lib/db.js';
import { products } from '../lib/schema.js';

export async function countProducts() {
  try {
    const count = await db.$count(products);
    return { count };
  } catch {
    return { error: 'The product count is unavailable. Please try again.' };
  }
}
