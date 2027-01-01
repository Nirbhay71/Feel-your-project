'use client';

import { useEffect, useState } from 'react';
import { fetchProducts } from '../lib/api.js';

const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export default function ProductCatalog() {
  const [products, setProducts] = useState(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetchProducts(controller.signal)
      .then((rows) => {
        if (!controller.signal.aborted) setProducts(rows);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [attempt]);

  function retry() {
    setError(false);
    setAttempt((previous) => previous + 1);
  }

  if (error) {
    return (
      <div className="catalog-state">
        <p role="alert">The catalog is unavailable. Check that the demo database is running.</p>
        <button type="button" onClick={retry}>Retry</button>
      </div>
    );
  }
  if (products === null) return <p className="catalog-state" role="status">Loading products…</p>;
  if (products.length === 0) return <p className="catalog-state" role="status">There are no products in the catalog.</p>;

  return (
    <table aria-label="Product catalog">
      <thead>
        <tr><th scope="col">Product</th><th scope="col">Price</th></tr>
      </thead>
      <tbody>
        {products.map((product) => (
          <tr key={product.id}>
            <th scope="row">{product.name}</th>
            <td>{currency.format(product.price)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
