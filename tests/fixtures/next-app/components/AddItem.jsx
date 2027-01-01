'use client';

import { useActionState } from 'react';
import { removeItem } from '../app/actions.js';

// The form's action comes in as a prop; the other button calls one itself.
export default function AddItem({ action }) {
  const [, submit] = useActionState(action, null);
  return (
    <form className="add" action={submit}>
      <input name="name" defaultValue="date" />
      <button type="submit">Add</button>
      <button type="button" onClick={() => removeItem('date')}>Remove</button>
    </form>
  );
}
