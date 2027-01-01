// Types for @feel-dev/vite-plugin (the package itself is plain JavaScript).
import type { Plugin } from 'vite';

export interface FeelViteOptions {
  /** Connection string for the table view (Postgres, MySQL, MariaDB or SQLite). */
  database?: string;
  /** Folder with frontend and backend, if not the nearest .git above Vite's root. */
  projectRoot?: string;
}

/** Dev-only Vite plugin that tags JSX elements, injects the Feel client, and mounts the agent. */
export default function feel(options?: FeelViteOptions): Plugin;
