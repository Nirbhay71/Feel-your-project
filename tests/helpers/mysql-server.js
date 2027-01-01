// A tiny MySQL server on a free local port, for the tests of the MySQL drivers:
// mysql2's own createServer(), answering from a script.
import path from 'node:path';
import { createRequire } from 'node:module';
import mysql from 'mysql2';

//   SQL with "nope"        → error 1146 (no such table)
//   SELECT … (upper case)  → 2 rows
//   select … (Drizzle)     → no rows
//   anything else          → OK, 3 rows affected (and whether a transaction is open)
//   prepared (execute)     → OK, 1 row affected
// Every statement it receives goes into serverLog, so tests can check that
// nothing extra is ever sent.

export const serverLog = [];

// mysql2 doesn't export its packet writer; an absolute path gets past its
// package "exports" (only needed to answer COM_STMT_PREPARE).
const require = createRequire(import.meta.url);
const Packet = require(path.join(path.dirname(require.resolve('mysql2')), 'lib', 'packets', 'packet.js'));

const ID_COLUMN = { name: 'id', columnType: 3, columnLength: 11, characterSet: 63, flags: 0, decimals: 0, catalog: 'def', schema: 'feel', table: 't', orgTable: 't', orgName: 'id' };

export const server = mysql.createServer();
let statementId = 1;
server.on('connection', (conn) => {
  // The fake auth answer is sent as packet 2; every exchange after that
  // starts again at 0 — otherwise the client warns "packets out of order".
  conn.serverHandshake({
    protocolVersion: 10,
    serverVersion: '8.0.0-fake',
    connectionId: 1,
    statusFlags: 2,
    characterSet: 8,
    capabilityFlags: 0xffffff,
    authCallback: (_, done) => {
      conn.sequenceId = 2;
      done(null);
      conn.sequenceId = 0;
    },
  });
  conn.on('error', () => {}); // the client hanging up is fine
  let serverStatus = 2; // autocommit; +1 inside a transaction
  const reply = (fn) => (...args) => {
    fn(...args);
    conn.sequenceId = 0;
  };
  conn.on(
    'query',
    reply((sql) => {
      serverLog.push(sql);
      if (/nope/.test(sql)) return conn.writeError({ code: 1146, message: "Table 'feel.nope' doesn't exist" });
      if (/^\s*SELECT/.test(sql)) return conn.writeTextResult([{ id: 1 }, { id: 2 }], [ID_COLUMN]);
      if (/^\s*select/.test(sql)) return conn.writeTextResult([], [ID_COLUMN]);
      if (/^(start transaction|commit|rollback)/i.test(sql)) serverStatus = /^start/i.test(sql) ? 3 : 2;
      conn.writeOk({ affectedRows: 3, serverStatus });
    }),
  );
  conn.on(
    'stmt_prepare',
    reply((sql) => {
      serverLog.push(sql);
      // COM_STMT_PREPARE_OK: 0x00, statement id, 0 columns, 0 params, 0x00, 0 warnings
      const buf = Buffer.alloc(4 + 12);
      const p = new Packet(0, buf, 0, buf.length);
      p.offset = 4;
      p.writeInt8(0);
      p.writeInt32(statementId++);
      p.writeInt16(0);
      p.writeInt16(0);
      p.writeInt8(0);
      p.writeInt16(0);
      conn.writePacket(p);
    }),
  );
  conn.on(
    'stmt_execute',
    reply(() => conn.writeOk({ affectedRows: 1 })),
  );
  conn.on('ping', reply(() => conn.writeOk())); // mysql's pool, each time it hands a connection out
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

// mysql2's Server wraps a net.Server as the private _server and has no
// address() of its own.
export const config = { host: '127.0.0.1', port: server._server.address().port, user: 'feel', password: 'feel', database: 'feel' };
