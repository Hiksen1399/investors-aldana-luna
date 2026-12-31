// SPEC-004 RF-04 · Copia los DATOS del PostgreSQL local (Docker) a Supabase.
// Las tablas y relaciones ya deben existir en el destino: las crea `prisma migrate deploy`.
//
//   1. Guarda SUPABASE_DB_URL=... (Session pooler, puerto 5432) en backend/.env.supabase (ignorado por git).
//   2. node scripts/migrar-a-supabase.mjs              -> solo revisa, no escribe nada
//   3. node scripts/migrar-a-supabase.mjs --ejecutar   -> copia y compara fila por fila los conteos
//
// Seguridad: nunca imprime la URL; se detiene si el destino ya tiene usuarios; todo va en una transacción.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const CONTAINER = process.env.PG_CONTAINER ?? 'mi-portafolio-postgres';
const SOURCE_DB = process.env.SOURCE_DB ?? 'mi_portafolio';
const execute = process.argv.includes('--ejecutar');
const envFile = fileURLToPath(new URL('../backend/.env.supabase', import.meta.url));

function fail(message) { console.error(`\nERROR: ${message}`); process.exit(1); }

function targetUrl() {
  const fromFile = existsSync(envFile) ? /^SUPABASE_DB_URL=(.+)$/m.exec(readFileSync(envFile, 'utf8'))?.[1] : undefined;
  const raw = (process.env.SUPABASE_DB_URL ?? fromFile ?? '').trim().replace(/^["']|["']$/g, '');
  if (!raw) fail('Falta SUPABASE_DB_URL en backend/.env.supabase.');
  let url;
  try { url = new URL(raw); } catch { fail('SUPABASE_DB_URL no es válida. Si la contraseña tiene símbolos, codifícalos (@ es %40, # es %23).'); }
  if (url.port === '6543') fail('Usa el Session pooler (puerto 5432), no el Transaction pooler (6543).');
  const local = ['localhost', '127.0.0.1', 'host.docker.internal'].includes(url.hostname);
  url.search = local ? '' : '?sslmode=require'; // quita parámetros de Prisma que psql no entiende
  return url.toString();
}

const TARGET_URL = targetUrl();

/** Ejecuta un comando en el contenedor; la URL viaja por entorno, nunca como argumento visible. */
function inContainer(script, input) {
  const result = spawnSync('docker', ['exec', '-i', '-e', 'TARGET_URL', '-e', 'SOURCE_DB', CONTAINER, 'sh', '-c', script], {
    input, encoding: 'utf8', maxBuffer: 1024 ** 3, env: { ...process.env, TARGET_URL, SOURCE_DB },
  });
  if (result.error) fail(`No se pudo usar Docker: ${result.error.message}`);
  if (result.status !== 0) fail((result.stderr || 'falló el comando').replaceAll(TARGET_URL, '<destino>').trim());
  return result.stdout;
}

const PSQL = 'psql -X -q -v ON_ERROR_STOP=1 -At';
const source = (sql) => inContainer(`${PSQL} -U "$POSTGRES_USER" -d "$SOURCE_DB"`, sql);
const target = (sql) => inContainer(`${PSQL} "$TARGET_URL"`, sql);

const COUNTS = `select table_name || '=' || (xpath('/row/c/text()', query_to_xml(format('select count(*) c from public.%I', table_name), false, true, '')))[1]::text
  from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' and table_name <> '_prisma_migrations' order by 1;`;
const MIGRATIONS = 'select migration_name from _prisma_migrations where finished_at is not null and rolled_back_at is null order by 1;';
const FOREIGN_KEYS = "select count(*) from pg_constraint where contype = 'f' and connamespace = 'public'::regnamespace;";
const parse = (text) => Object.fromEntries(text.trim().split(/\r?\n/).filter(Boolean).map((line) => { const [k, v] = line.split('='); return [k, Number(v)]; }));

if (target("select to_regclass('public._prisma_migrations') is not null;").trim() !== 't') fail('El destino no tiene las tablas. Ejecuta antes `prisma migrate deploy` contra Supabase.');
if (source(MIGRATIONS) !== target(MIGRATIONS)) fail('El origen y el destino no tienen las mismas migraciones. Aplica `prisma migrate deploy` en ambos.');
if (source(FOREIGN_KEYS) !== target(FOREIGN_KEYS)) fail('El número de relaciones (llaves foráneas) no coincide.');

// Las sesiones y los enlaces de recuperación son de este computador: no se copian.
const SKIPPED = ['sessions', 'password_reset_tokens'];
const before = parse(source(COUNTS));
const destination = parse(target(COUNTS));
console.log(`Origen: ${SOURCE_DB}. Tablas: ${Object.keys(before).length}. Relaciones: ${source(FOREIGN_KEYS).trim()}.`);
console.table(Object.entries(before).filter(([, rows]) => rows).map(([tabla, filas]) => ({ tabla, filas, seCopia: SKIPPED.includes(tabla) ? 'no' : 'sí' })));
if (destination.users) fail(`El destino ya tiene ${destination.users} usuario(s). No se toca para no borrar datos.`);
if (!execute) { console.log('Revisión correcta. No se escribió nada. Repite con --ejecutar para copiar.'); process.exit(0); }

const data = inContainer('pg_dump -U "$POSTGRES_USER" -d "$SOURCE_DB" --data-only --schema=public --exclude-table=public._prisma_migrations --no-owner --no-privileges');
const tables = Object.keys(before).map((name) => `public."${name}"`).join(', ');
target([
  'BEGIN;',
  // El destino solo tiene los catálogos que insertan las migraciones; se reemplazan por los del origen.
  `TRUNCATE ${tables};`,
  'SET LOCAL session_replication_role = replica;',
  data,
  'SET LOCAL session_replication_role = origin;',
  ...SKIPPED.map((name) => `DELETE FROM public."${name}";`),
  'COMMIT;',
].join('\n'));

const after = parse(target(COUNTS));
const different = Object.keys(before).filter((name) => after[name] !== (SKIPPED.includes(name) ? 0 : before[name]));
if (different.length) fail(`Los conteos no coinciden en: ${different.join(', ')}.`);
console.log(`Listo: ${Object.values(after).reduce((a, b) => a + b, 0)} filas copiadas y los conteos de las ${Object.keys(after).length} tablas coinciden.`);
