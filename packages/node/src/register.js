// Side-effect entry point. Put this as the FIRST import of your server:
//
//   import '@feel-dev/node/register';
//
// It patches Express, pg, mysql2, mysql, mariadb, better-sqlite3, @libsql/client and
// Drizzle (whichever are installed) before your own files run. Does nothing in production.

import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { instrumentExpress, instrumentPg, instrumentMysql2, instrumentMysql, instrumentMariadb, wrapMariadb, instrumentBetterSqlite3, instrumentLibsql, instrumentNodeSqlite, instrumentDrizzle } from './index.js';

const DIALECTS = ['pg-core', 'mysql-core', 'sqlite-core', 'singlestore-core'];
const LIBSQL = ['sqlite3', 'http', 'ws'].map((name) => `@libsql/client/${name}`);

if (process.env.NODE_ENV !== 'production') {
  // require() is synchronous, so the patches are in place before the next
  // import in your server file runs. Both packages are CommonJS, so this is
  // the same instance your `import express from 'express'` gets.
  const require = createRequire(import.meta.url);
  const tryRequire = (name) => {
    try {
      return require(name);
    } catch {
      return null; // not installed — skip
    }
  };
  const tryImport = (name) => import(name).catch(() => null);

  const express = tryRequire('express');
  if (express) instrumentExpress(express);

  const pg = tryRequire('pg');
  if (pg) instrumentPg(pg);

  // mysql2 is CommonJS only (no "import" condition in its exports), so
  // `import mysql from 'mysql2/promise'` loads the same lib/* modules this
  // require patches.
  const mysql2 = tryRequire('mysql2');
  if (mysql2) instrumentMysql2(mysql2);

  // CommonJS only, too.
  const mysql = tryRequire('mysql');
  if (mysql) instrumentMysql(mysql);

  // mariadb 3.5+ ships two copies: ES modules for import, whose classes are
  // reached by file (its "exports" hide them from a bare name), and one
  // CommonJS bundle for require(), which gets other exports in require's cache.
  // Before 3.5 the same files serve both.
  if (tryRequire('mariadb')) {
    const entry = require.resolve('mariadb');
    const bundled = path.basename(entry) === 'promise.cjs';
    const cached = bundled && require.cache[entry];
    if (cached) cached.exports = wrapMariadb(cached.exports);
    const lib = path.join(path.dirname(entry), bundled ? '../lib' : 'lib');
    const load = (file) => tryImport(pathToFileURL(path.join(lib, file)).href);
    Promise.all([load('pool-promise.js'), load('connection-promise.js')])
      .then(([pool, connection]) => instrumentMariadb({ pool, connection }))
      .catch(() => {});
  }

  // CommonJS only, too.
  const betterSqlite3 = tryRequire('better-sqlite3');
  if (betterSqlite3) instrumentBetterSqlite3(betterSqlite3);

  // Opt-in to avoid Node's ExperimentalWarning on apps that don't use node:sqlite.
  if (process.env.FEEL_NODE_SQLITE === '1') {
    const nodeSqlite = tryRequire('node:sqlite');
    if (nodeSqlite) instrumentNodeSqlite(nodeSqlite);
  }

  // libsql ships a CommonJS and an ES module copy, like Drizzle below.
  if (tryRequire('@libsql/client')) {
    instrumentLibsql(LIBSQL.map(tryRequire));
    Promise.all(LIBSQL.map(tryImport))
      .then(instrumentLibsql)
      .catch(() => {});
  }

  // Drizzle ships two copies: CommonJS for require(), ES modules for import.
  // Patch both — whichever your server uses. The ES copy loads
  // asynchronously, which is fine: it's in place long before the first
  // request arrives. (A top-level await here would break require().)
  const drizzle = (load) => ({
    dialects: DIALECTS.map((d) => load(`drizzle-orm/${d}`)),
    relational: DIALECTS.map((d) => load(`drizzle-orm/${d}/query-builders/query`)),
  });
  if (tryRequire('drizzle-orm')) {
    instrumentDrizzle(drizzle(tryRequire));
    const esm = drizzle(tryImport);
    Promise.all([...esm.dialects, ...esm.relational])
      .then((mods) => instrumentDrizzle({ dialects: mods.slice(0, DIALECTS.length), relational: mods.slice(DIALECTS.length) }))
      .catch(() => {});
  }
}
