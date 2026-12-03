import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../../../src/worker/db.js';
import { retrieve } from '../../../src/worker/lib/retrieval.js';
import { rankObservations } from '../../../src/worker/lib/search-terms.js';
import { seed, row } from '../../helpers/seed.js';

const NOW = new Date('2026-12-01T00:00:00.000Z');

// A made-up project, oldest first.
const CORPUS = {
  jwt: ['เปลี่ยนจาก JWT มาใช้ session cookie เพราะเพิกถอนสิทธิ์ได้ทันที', 'src/auth/session.js', 'authentication, login, ล็อกอิน', 'decision'],
  rate: ['Added rate limiting to the login endpoint, five attempts per minute', 'src/auth/limit.js', 'จำกัดจำนวนครั้ง, brute force'],
  pool: ['ฐานข้อมูล Postgres ใช้ connection pool ขนาด 20', 'src/db/pool.js', 'database, การเชื่อมต่อ'],
  migrate: ['Database migration 12 adds an index on orders.customer_id', 'db/migrations/12.sql', 'ฐานข้อมูล, ดัชนี'],
  backup: ['ตั้ง cron สำรองฐานข้อมูลทุกคืนตอนตีสอง', 'ops/backup.sh', 'backup, database'],
  vitest: ['Chose vitest over jest because the suite starts faster', 'vitest.config.ts', 'ทดสอบ, test runner', 'decision'],
  flaky: ['เทส checkout ล้มเป็นบางครั้งเพราะรอ animation ไม่จบ', 'test/checkout.spec.ts', 'flaky, playwright'],
  money: ['ยอดเงินเก็บเป็นสตางค์ชนิด integer ห้ามใช้ float', 'src/billing/money.js', 'currency, billing, ปัดเศษ', 'decision'],
  budget: ['งบ ค่าโฆษณาเดือนนี้ต้องดึงจาก API ใหม่', 'src/reports/ads.js', 'budget, report'],
  invoice: ['Invoice PDF generation moved to a background queue', 'src/billing/invoice.js', 'ใบแจ้งหนี้, คิว'],
  queue: ['คิวงานเบื้องหลังใช้ BullMQ บน Redis', 'src/jobs/queue.js', 'queue, background job'],
  redis: ['Redis eviction policy set to allkeys-lru after the memory alert', 'infra/redis.conf', 'แคช, หน่วยความจำ'],
  cache: ['หน้าแรกแคชผลลัพธ์ไว้หกสิบวินาที', 'src/pages/home.tsx', 'cache, page, performance'],
  invalidate: ['Cache invalidation for product pages happens on publish', 'src/pages/product.tsx', 'แคช, สินค้า'],
  image: ['รูปสินค้าย่อด้วย sharp ก่อนอัปโหลดขึ้น S3', 'src/media/resize.js', 'image, upload'],
  s3: ['S3 bucket now blocks public access, files are served through signed URLs', 'infra/s3.tf', 'ความปลอดภัย, security'],
  i18n: ['ข้อความหน้าเว็บภาษาไทยย้ายไปอยู่ในไฟล์ locales/th.json', 'locales/th.json', 'i18n, translation'],
  tz: ['Timestamps are stored in UTC and shown in Asia/Bangkok', 'src/lib/time.js', 'เขตเวลา, timezone', 'decision'],
  deploy: ['ดีพลอยผ่าน GitHub Actions เมื่อ merge เข้า main', '.github/workflows/deploy.yml', 'deploy, ci'],
  rollback: ['Rollback means redeploying the previous image tag, no database down migrations', 'docs/ops.md', 'ย้อนเวอร์ชัน'],
  log: ['log ของ production ส่งเข้า Loki และเก็บสิบสี่วัน', 'infra/logging.yml', 'logging, observability'],
  search: ['ค้นหาสินค้าใช้ Meilisearch รองรับการพิมพ์ผิด', 'src/search/index.js', 'search, typo'],
  email: ['Order confirmation email is sent through Postmark', 'src/mail/order.js', 'อีเมล, คำสั่งซื้อ'],
  webhook: ['webhook จากธนาคารต้องตรวจลายเซ็น HMAC ก่อนอัปเดตสถานะการจ่าย', 'src/billing/webhook.js', 'payment, signature'],
  dark: ['Dark mode colours come from CSS variables on the root element', 'src/styles/theme.css', 'ธีมมืด'],
  form: ['ฟอร์มสมัครสมาชิกตรวจอีเมลซ้ำก่อนส่ง', 'src/pages/signup.tsx', 'signup, validation'],
  lint: ['ESLint now fails the build on unused variables', '.eslintrc', 'คุณภาพโค้ด'],
  api: ['API สาธารณะตอบ error เป็น RFC 7807', 'src/api/errors.js', 'error format'],
  mobile: ['The mobile layout breaks below 360px, fix the cart drawer', 'src/cart/drawer.tsx', 'มือถือ, ตะกร้า'],
  stock: ['สต็อกสินค้าตัดตอนจ่ายเงินสำเร็จ ไม่ใช่ตอนหยิบใส่ตะกร้า', 'src/orders/stock.js', 'inventory, checkout', 'decision'],
};

// What someone would type, and the one memory they are after.
const QUERIES = [
  ['session cookie', 'jwt'], ['ทำไมเลิกใช้ JWT', 'jwt'], ['login rate limiting', 'rate'], ['connection pool postgres', 'pool'],
  ['index orders customer', 'migrate'], ['สำรองฐานข้อมูล', 'backup'], ['why vitest', 'vitest'], ['เทส checkout ล้ม', 'flaky'],
  ['สตางค์ float', 'money'], ['งบ ค่าโฆษณา', 'budget'], ['invoice queue', 'invoice'], ['redis eviction', 'redis'],
  ['cache invalidation product', 'invalidate'], ['signed URLs bucket', 's3'], ['timezone Bangkok', 'tz'],
  ['rollback ดีพลอย image tag', 'rollback'], ['webhook ลายเซ็น', 'webhook'], ['ตัดสต็อกตอนไหน', 'stock'],
  ['cart drawer มือถือ', 'mobile'], ['ค้นหาสินค้า พิมพ์ผิด', 'search'], ['database migration', 'migrate'], ['the Redis cache memory', 'redis'],
  // One word many memories hold, one that few do.
  ['สินค้า sharp', 'image'], ['สินค้า Meilisearch', 'search'], ['ฐานข้อมูล ตีสอง', 'backup'], ['database previous', 'rollback'],
  ['billing สตางค์', 'money'], ['page publish', 'invalidate'], ['หน้า signup', 'form'], ['queue BullMQ', 'queue'],
];

function corpus() {
  const db = openDatabase(':memory:');
  const ids = {};
  Object.entries(CORPUS).forEach(([name, [text, file, keywords, kind = 'capture']], i) => {
    ids[name] = seed(db, { text, file, keywords, kind, ts: new Date(Date.UTC(2026, 9, 1 + i)).toISOString() });
  });
  return { db, ids, projectId: db.prepare('SELECT id FROM projects').get().id };
}

const all = (db) => db.prepare('SELECT * FROM observations ORDER BY id').all();
const run = (db, projectId, query, options = {}) =>
  retrieve(db, { projectId, query, rows: all(db), limit: 10, now: NOW, ...options }).map((r) => r.id);

function metrics(ids, search) {
  let first = 0;
  let three = 0;
  let reciprocal = 0;
  for (const [query, expected] of QUERIES) {
    const place = search(query).indexOf(ids[expected]) + 1;
    if (place === 1) first += 1;
    if (place > 0 && place <= 3) three += 1;
    if (place > 0) reciprocal += 1 / place;
  }
  const n = QUERIES.length;
  return { hit1: first / n, hit3: three / n, mrr: reciprocal / n };
}

test('on Thai and English questions it finds the wanted memory at least as well as word matching alone', (t) => {
  const { db, ids, projectId } = corpus();
  const before = metrics(ids, (q) => rankObservations(q, all(db), 10).map((r) => r.id));
  const after = metrics(ids, (q) => run(db, projectId, q));
  t.diagnostic(`words ${JSON.stringify(before)}`);
  t.diagnostic(`new   ${JSON.stringify(after)}`);
  for (const name of Object.keys(before)) assert.ok(after[name] >= before[name], `${name}: ${after[name]} < ${before[name]}`);
});

test('a memory holding the rarer word leads newer ones holding only a common word', () => {
  const db = openDatabase(':memory:');
  const rare = seed(db, { text: 'the kubernetes manifest pins the node version' });
  for (let i = 0; i < 6; i++) seed(db, { text: `release notes for version ${i}` });
  const projectId = db.prepare('SELECT id FROM projects').get().id;
  assert.strictEqual(run(db, projectId, 'kubernetes version')[0], rare);
  assert.strictEqual(run(db, projectId, 'kubernetes release')[0], rare);
});

test('matching more of the question still counts for more than one rare word', () => {
  const db = openDatabase(':memory:');
  const both = seed(db, { text: 'deploy script for staging' });
  seed(db, { text: 'zeppelin' });
  for (let i = 0; i < 6; i++) seed(db, { text: `deploy staging notes ${i} with a good deal of other text around them` });
  const projectId = db.prepare('SELECT id FROM projects').get().id;
  const found = run(db, projectId, 'deploy script zeppelin');
  assert.strictEqual(found[0], both);
});

test('words too short for the index are still found', () => {
  const { db, ids, projectId } = corpus();
  assert.ok(run(db, projectId, 'งบ').includes(ids.budget));
  const short = seed(db, { text: 'db password rotated' });
  assert.ok(run(db, projectId, 'db').includes(short));
});

test('punctuation that means something to the index is only text', () => {
  const { db, projectId } = corpus();
  for (const query of ['auth"', '"', 'file:src', 'a-b', 'NOT', 'cache AND OR (', 'session*', "o'clock ^redis"]) {
    assert.doesNotThrow(() => run(db, projectId, query), query);
  }
});

test('only the rows offered are returned, and never another project', () => {
  const { db, ids, projectId } = corpus();
  seed(db, { slug: 'other', text: 'redis eviction elsewhere' });
  const offered = [row(db, ids.cache)];
  const found = retrieve(db, { projectId, query: 'redis cache', rows: offered, limit: 10, now: NOW }).map((r) => r.id);
  assert.deepStrictEqual(found, [ids.cache]);
});

test('without the index it ranks by words', () => {
  const { db, ids, projectId } = corpus();
  db.exec('DROP TRIGGER observations_fts_ai; DROP TRIGGER observations_fts_ad; DROP TRIGGER observations_fts_au; DROP TABLE observations_fts');
  assert.strictEqual(run(db, projectId, 'redis eviction')[0], ids.redis);
});

const vector = (...values) => {
  const v = Float32Array.from(values);
  const length = Math.hypot(...v) || 1;
  return v.map((x) => x / length);
};
const store = (db, id, v, model = 'm') =>
  db.prepare('INSERT OR REPLACE INTO embeddings (observation_id, model, text_hash, vector) VALUES (?, ?, ?, ?)').run(id, model, 'h', Buffer.from(v.buffer));

test('with a query vector, a memory close in meaning is found though it shares no word', () => {
  const { db, ids, projectId } = corpus();
  store(db, ids.jwt, vector(1, 0, 0));
  store(db, ids.dark, vector(0, 1, 0));
  const options = { queryVector: vector(0.9, 0.1, 0), model: 'm' };
  assert.deepStrictEqual(run(db, projectId, 'ยืนยันตัวตนผู้เข้าระบบ zzz', {}).includes(ids.jwt), false);
  const found = run(db, projectId, 'zzzz qqqq', options);
  assert.deepStrictEqual(found, [ids.jwt]);
});

test('a memory both matching the words and close in meaning leads', () => {
  const { db, ids, projectId } = corpus();
  store(db, ids.cache, vector(1, 0));
  store(db, ids.redis, vector(0, 1));
  assert.strictEqual(run(db, projectId, 'แคช cache', { queryVector: vector(1, 0), model: 'm' })[0], ids.cache);
});

test('vectors from another model or of another size are left alone', () => {
  const { db, ids, projectId } = corpus();
  store(db, ids.jwt, vector(1, 0, 0), 'old-model');
  store(db, ids.dark, vector(1, 0));
  assert.deepStrictEqual(run(db, projectId, 'zzzz', { queryVector: vector(1, 0, 0), model: 'm' }), []);
});
