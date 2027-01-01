'use client';

import { useActionState } from 'react';
import { countProducts } from '../app/actions.js';

export default function ProductCount() {
  const [result, submit, pending] = useActionState(countProducts, null);

  return (
    <form className="count" action={submit}>
      <button type="submit" disabled={pending}>Count products</button>
      <p role="status">
        {pending ? 'Counting products…' : result?.error ?? (
          result ? `${result.count} products in PostgreSQL` : null
        )}
      </p>
    </form>
  );
}
