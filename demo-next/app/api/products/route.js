import { db } from '../../../lib/db.js';
import { products } from '../../../lib/schema.js';

export async function GET() {
  try {
    const rows = await db.select().from(products).orderBy(products.id);
    return Response.json(rows);
  } catch {
    return Response.json({ error: 'The product catalog is unavailable.' }, { status: 503 });
  }
}
