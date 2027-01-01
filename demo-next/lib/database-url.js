export function databaseUrl() {
  return process.env.DATABASE_URL ?? 'postgres://feel:feel@localhost:5433/feel_demo';
}
