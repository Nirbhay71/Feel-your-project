import ProductCatalog from '../components/ProductCatalog.jsx';
import ProductCount from '../components/ProductCount.jsx';

export default function Dashboard() {
  return (
    <main>
      <header className="page-header">
        <p className="brand">Feel / Next.js</p>
        <h1>Product dashboard</h1>
        <p>Follow the data behind a product, from its React component to PostgreSQL.</p>
      </header>
      <section className="catalog" aria-labelledby="catalog-heading">
        <header className="section-header">
          <h2 id="catalog-heading">Product catalog</h2>
          <p><kbd>Alt</kbd> + right-click a product row to inspect its route and SQL.</p>
        </header>
        <ProductCatalog />
      </section>
      <section className="action" aria-labelledby="action-heading">
        <h2 id="action-heading">Server Action</h2>
        <p>Count the products, then <kbd>Alt</kbd> + right-click the button to inspect the query.</p>
        <ProductCount />
      </section>
    </main>
  );
}
