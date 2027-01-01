'use client';

import ItemList from './ItemList.jsx';
import AddItem from './AddItem.jsx';
import { addItem } from '../app/actions.js';

export default function Dashboard() {
  return (
    <section className="dashboard">
      <h1>Items</h1>
      <ItemList />
      <AddItem action={addItem} />
    </section>
  );
}
