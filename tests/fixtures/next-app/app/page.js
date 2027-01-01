// Home page — a Server Component that renders the client dashboard, and a form
// whose action is written in place and uses a variable around it.
import Dashboard from '../components/Dashboard.jsx';
import { pool } from '../lib/db';

export default function Page() {
  const name = 'banana';
  return (
    <main>
      <Dashboard />
      <form
        className="touch"
        action={async () => {
          'use server';
          await pool.query('UPDATE items SET name = name WHERE name = $1', [name]);
        }}
      >
        <button>Touch</button>
      </form>
    </main>
  );
}
