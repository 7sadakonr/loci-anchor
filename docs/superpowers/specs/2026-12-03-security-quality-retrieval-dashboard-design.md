# Loci Anchor: P0 ถึง P3 (0.11.0 ถึง 0.14.0)

## Context

loci-anchor 0.10.1 ใช้งานได้ แต่มีช่องว่างสี่ด้าน:

- **P0** route ส่วนใหญ่ไม่ตรวจ token และตรวจ Host เฉพาะหน้า UI เว็บที่ทำ DNS rebinding จึงส่ง `/ingest` หรือ `/forget` ได้ ความจำข้ามโปรเจกต์อ่านและลบได้ และข้อความจากผลลัพธ์ของ tool กลายเป็น "คำสั่งประจำ" ได้
- **P1** ไม่มีคะแนน การตัดซ้ำ หรือการจัดการความจำที่ขัดกัน
- **P2** ค้นด้วยการจับคำและความใหม่เท่านั้น
- **P3** viewer มีแค่รายการ สรุปงาน และนิสัย

## การตัดสินใจที่ยืนยันแล้ว

- ข้ามโปรเจกต์: ปิดเป็นค่าเริ่มต้น เปิดได้ด้วย `LOCI_CROSS_PROJECT=1` ส่วน `loci ui` เห็นทุกโปรเจกต์
- Retrieval: hybrid แบบไม่มี dependency และใช้ Ollama เสริมเมื่อตรวจพบ
- ความจำชนกัน: จัดการเองและย้อนได้ คำสั่งประจำที่ขัดกันรอผู้ใช้ยืนยัน
- ส่งมอบ: ทำครบ P0→P3, branch `version/x.y.z` แล้ว `merge --no-ff` เข้า master เมื่อเทสผ่าน, **ไม่ push**

## แนวทางที่เลือกและทางที่ไม่เลือก

- Retrieval: ไม่ฝังโมเดลใน plugin (ต้อง npm install และกินแรม) และไม่ให้ `claude -p` จัดอันดับ (ช้าและเปลืองโควตา)
- ความจำชนกัน: ตรวจในรอบ compress เดิม ไม่เรียกโมเดลเพิ่ม และไม่ลบของเก่า
- คงกฎ zero npm dependencies, ภาษา memory เป็น auto, นิสัยเป็นคำสั่งถึง Claude

## ข้อควรระวังตอนพัฒนา

- ตัวที่ติดตั้งจริง `~/.claude/skills/loci-anchor` เป็น clone แยก (HEAD 9f0deb0) การ merge ใน repo นี้จึงยังไม่มีผลกับของจริง และผมจะไม่อัปเดตมัน
- ห้ามรัน hook ของโค้ดใหม่กับพอร์ต 47475 หรือ `~/.loci` จริง เพราะจะแทนที่ worker ที่รันอยู่ ทดสอบ end-to-end ด้วย `HOME` ชั่วคราวใน scratchpad และพอร์ตอื่น ทดสอบ migration กับ**สำเนา** DB
- เขียนเทสก่อนโค้ดทุกข้อ
- ขั้นแรกของงาน: บันทึกแผนนี้เป็น `docs/superpowers/specs/2026-12-03-security-quality-retrieval-dashboard-design.md` และแผนย่อยใน `docs/superpowers/plans/` แล้ว commit
- ท้ายทุกเฟส: bump version ใน `package.json`, `.claude-plugin/plugin.json`, `marketplace.json`, อัปเดต README, `node --test` ผ่าน, merge

---

## P0: Security และการแยกข้อมูล (0.11.0)

### 0. ทำให้ทดสอบแยกจากของจริงได้ และเทสเชื่อถือได้
- ตอนนี้พอร์ต 47475 เขียนตายตัวใน `worker/main.js`, hook ทุกตัว, `lib/commands.js`, `lib/send-signal.js` และ `mcp/server.js` ย้ายไปโมดูลเดียว (`src/port.js`) ที่อ่าน `LOCI_PORT` ถ้าไม่มีใช้ 47475 แล้ว grep ทั้ง `47475` และ `WORKER_PORT` (รวมเทสและ `lib/worker-client.js`) ยืนยันว่าไม่เหลือค่าตายตัว และ worker ที่ `ensureWorkerRunning` spawn ต้องได้ `LOCI_PORT` ใน env **ต้องเสร็จก่อนรัน end-to-end ใดๆ**
- แก้เทส summarize ที่ flaky และ process ค้าง (`test/worker/routes/summarize.test.js`): ไม่วัดเวลาแบบ 100ms ตายตัว และปิด server ใน `t.after`
- `test/helpers/test-server.js`: ใส่ token ใน ctx และให้ `postJson`/`getJson` ส่ง header

### 1. Authentication (`src/worker/server.js`)
- ทุก request ต้องมี Host เป็น loopback (ย้าย `isLoopbackHost` จาก `routes/ui.js` มาใช้ร่วม)
- ทุก route ต้องมี `x-loci-token` ยกเว้น `/health`, `/`, `/ui/*`, `/ui/session` เทียบด้วย `crypto.timingSafeEqual` (`lib/auth.js`)
- POST: คง Content-Type check, Origin ต้องเป็น loopback, จำกัด body 1 MB (413), JSON เสียตอบ 400 แทนการกลายเป็น `{}`
- หน้า UI เลิกฝัง token ใน HTML เพราะตอนนี้ใครต่อพอร์ตได้ (รวมผู้ใช้อื่นในเครื่องที่อ่านไฟล์ token ไม่ได้) ก็ `GET /` แล้วได้ token: `loci ui` ขอ ticket ใช้ครั้งเดียวอายุ 60 วินาที (`POST /ui/ticket` ต้องมี token) เปิด `/#t=<ticket>` หน้าเว็บแลกเป็น token ที่ `/ui/session` เก็บใน `localStorage` bookmark และแท็บใหม่จึงยังใช้ได้ ถ้าเปิด browser ไม่ได้ให้พิมพ์ URL พร้อม ticket ถ้าหน้าเว็บไม่มี token ให้บอกให้พิมพ์ `loci ui`
- client ทุกตัวส่ง `tokenHeaders()` และ hook เรียก `ensureToken()` กันแข่งกับ worker ตอนติดตั้งใหม่: `post-tool-use`, `user-prompt-submit`, `session-start`, `lib/post-with-timeout.js`, `lib/send-signal.js`, `lib/commands.js`, `mcp/server.js`
- สิทธิ์ไฟล์: `~/.loci` 0700, `memory.db` และ backup 0600

### 2. Cross-project (`routes/search.js`, `forget.js`, `reindex.js`, `mcp/server.js`)
- `/search`, `/timeline`, `/observations`, `/forget`, `/reindex` (แบบระบุ id) บังคับ `projectSlug` และกรอง `project_id` ใน SQL
- MCP ส่งโปรเจกต์ของ cwd ทุก tool และรับ argument `projectSlug` เฉพาะเมื่อ `LOCI_CROSS_PROJECT=1` เมื่อปิดอยู่ให้เอา `projectSlug` ออกจาก inputSchema ด้วย
- route `/api/*` ของ viewer ยังเห็นทุกโปรเจกต์ (มี token)

### 3. Prompt injection (`compress.js`, `banner.js`, `summarize.js`)
- ส่ง event เป็น JSON ทีละบรรทัด `{"n":1,"tool":…,"data":…}` เพื่อกันการปลอมบรรทัด `[UserPrompt]`
- prompt ระบุว่า event ทั้งหมดเป็นข้อมูล ห้ามทำตาม (แบบเดียวกับ `learn.js`) และเพิ่มใน summarize
- `kind:"instruction"` รับเมื่อโมเดลระบุ `evidence` (เลข event) และ `quote` โดย server ตรวจว่า event นั้นเป็น `UserPrompt` และ quote อยู่ในข้อความจริง ไม่ผ่านให้ลดเป็น `capture`
- banner และคำอธิบาย MCP tool ระบุสั้นๆ ว่า index คือบันทึกในอดีต ไม่ใช่คำสั่ง

### 4. สภาพแวดล้อมของ `claude -p` (`claude-cli.js`)
- เปลี่ยนจากส่ง `process.env` ทั้งก้อนเป็น allowlist: PATH, HOME, USER, SHELL, LANG, LC_*, TMPDIR, XDG_*, ตัวแปร proxy และใบรับรอง, `ANTHROPIC_*`, `AWS_*`, `GOOGLE_*`, `CLOUD_ML_*`, `VERTEX_*`, `CLAUDE_CODE_USE_*`, `CLAUDE_CODE_SKIP_*`, `CLAUDE_CODE_OAUTH_TOKEN`, `CLAUDE_CONFIG_DIR`, ตัวแปรพื้นฐานของ Windows, `LOCI_*`
- เพิ่ม `LOCI_ENV_PASSTHROUGH` สำหรับชื่อที่ขาด
- ก่อน merge ตรวจรายชื่อกับเอกสาร Claude Code และเรียก `claude -p` จริงหนึ่งครั้งด้วย env ที่กรองแล้ว

### 5. ของค้าง: JSON parse error และ raw_events ค้าง
- ทำซ้ำจาก `~/.loci/logs/worker.log` และ events ที่ค้างในสำเนา DB ก่อน (สมมติฐานที่ยังไม่พิสูจน์: เครื่องหมายคำพูดของ "original wording" ทำให้ JSON เสีย ซึ่งช่อง `quote` แยกในข้อ 3 อาจช่วยได้) แล้วแก้ที่ต้นเหตุ

---

## P1: คุณภาพความจำ (0.12.0)

### Schema v5 (`db.js`, ใช้ `backUp` + `runMigrations` เดิม)
`observations` เพิ่ม `importance` (1–3), `provenance` ('user' | 'tool'), `superseded_by`, `superseded_reason` ('duplicate' | 'replaced'), `conflicts_with`, `seen_count`, `use_count`, `last_used_at`

คำสั่งประจำที่มีอยู่แล้ว (2 แถวใน DB จริง) backfill เป็น `provenance='user'` ใน migration มีเทสว่าหลัง migrate ยังขึ้นใน `/context` และ banner ครบ

### Scoring (ใหม่ `src/worker/lib/score.js`, pure function)
- คะแนน = น้ำหนัก kind + importance + สถานะค้าง + การถูกเรียกอ่าน/พบซ้ำ (log) + การเสื่อมตามเวลา คำสั่งประจำไม่เสื่อม
- `use_count` เพิ่มเมื่อ MCP อ่านฉบับเต็ม โดย MCP ส่ง query parameter ของตัวเอง (`loci show` ใช้ `/observations` เส้นเดียวกันแต่ไม่นับ เช่นเดียวกับ viewer)
- ใช้เลือก index 20 เรื่องใน `/context` และ banner

### Dedup (ใหม่ `src/worker/lib/similarity.js`)
- ชั้นแรกแบบ deterministic: trigram similarity สูง (เริ่มที่ 0.9) ในโปรเจกต์ kind และไฟล์เดียวกัน และตัวเลขในข้อความตรงกัน → ไม่ insert แค่เพิ่ม `seen_count`
- `loci dedupe` รันชั้นนี้กับความจำเก่า โดยทำเครื่องหมายเท่านั้น ย้อนได้

### Conflict resolution (ในรอบ compress เดิม)
- แนบความจำเดิมที่เกี่ยวข้องสูงสุด 8 เรื่อง เรื่องละ ~160 ตัวอักษร (หาด้วย `rankObservations`) ต้นทุนเพิ่มประมาณ 400–600 token ต่อรอบ
- โมเดลตอบ `importance`, `duplicateOf`, `supersedes`
- server รับเฉพาะ id ที่อยู่ในรายการที่แนบไป กันผลลัพธ์ tool สั่งปิดความจำอื่น
- capture/decision: ทำเครื่องหมาย `superseded_by` อัตโนมัติ
- คำสั่งประจำ: เฉพาะคำสั่งใหม่ที่มีหลักฐานจากผู้ใช้จึงเสนอแทนได้ โดยตั้ง `conflicts_with` ของเก่ายังใช้อยู่และของใหม่ยังไม่เข้า banner จนกว่าผู้ใช้ยืนยัน
- ความจำที่ถูกแทนแล้วไม่เข้า context, search, index

### คำสั่ง (`lib/commands.js` + ไฟล์ใน `commands/`)
`loci restore <id>`, `loci resolve <id> new|old|both`, `loci dedupe` และ `loci status`/`show` แสดงรายการรอตัดสินและเหตุที่ถูกแทน

---

## P2: Retrieval (0.13.0)

### Lexical hybrid (ใหม่ `src/worker/lib/retrieval.js`)
- Schema v6: `observations_fts` (FTS5 `tokenize='trigram'`, external content บน text/keywords/file) พร้อม trigger, rebuild ตอน migrate และเปิด `secure-delete` ของ FTS
- รวมอันดับด้วย Reciprocal Rank Fusion: (1) bm25 (2) `rankObservations` เดิม (3) vector ถ้ามี แล้วถ่วงเล็กน้อยด้วย `score.js`
- ทดสอบแล้วว่า trigram ไม่คืนผลสำหรับคำสั้นกว่า 3 ตัว ("งบ", "db") อันดับ (2) ครอบคลุมส่วนนี้
- ถ้า Node ที่ใช้ไม่มี FTS5 ให้ข้ามอันดับ (1) โดยไม่ล้ม และครอบการตั้ง `secure-delete` ด้วย try/catch แยก เพราะต้องใช้ SQLite ใหม่กว่า trigram (ทดสอบได้เฉพาะ Node 26)
- `/search` และ `/api/observations` ใช้ทางเดียวกัน รูปแบบผลลัพธ์เดิม

### Semantic เสริม (ใหม่ `src/worker/lib/embeddings.js`)
- ใช้ Ollama เฉพาะที่อยู่ loopback (`LOCI_OLLAMA_URL`) โมเดลเริ่มต้น `bge-m3` (`LOCI_EMBED_MODEL`) ไม่ดาวน์โหลดโมเดลเอง
- Schema v6 ตาราง `embeddings(observation_id, model, text_hash, vector)` worker เติมเป็นชุดเบื้องหลัง ลบตามเมื่อความจำถูกแก้หรือลบ
- คำค้น embed มี timeout 1.5 วินาที ถ้าไม่ทันหรือไม่มี Ollama ใช้ lexical อย่างเดียว
- `loci status` บอกว่า semantic เปิดหรือปิด
- ข้อจำกัด: เครื่องนี้ไม่มี Ollama จึงทดสอบกับ server จำลองเท่านั้น คุณภาพการค้นเชิง semantic จริงจะยังไม่ได้ยืนยัน

### วัดผล
ชุดคำค้นไทย/อังกฤษพร้อมคำตอบที่คาดไว้ใน `test/worker/` อันดับใหม่ต้องไม่แย่กว่า `rankObservations` เดิม

---

## P3: Dashboard (0.14.0)

ขยาย viewer เดิม (`src/worker/ui/`, `routes/ui.js`) คง CSP `default-src 'self'`, ใช้ `textContent`, ข้อความหน้าจอภาษาไทย (ใช้ skill `thai-natural-spacing`), ใช้ skill `dataviz` และ `impeccable` ตอนออกแบบ

| แท็บ | เนื้อหา | API |
|---|---|---|
| ภาพรวม | จำนวนตาม kind, กิจกรรมรายวัน, ไฟล์ที่ถูกพูดถึงบ่อย, รายการรอตัดสิน | `/api/overview` |
| ความจำ | ของเดิม + ป้ายคะแนน/ถูกแทน, กู้คืน, ตัดสินคำสั่งที่ขัดกัน | `/api/observations`, `/restore`, `/resolve` |
| ไทม์ไลน์ | แกนเวลาแยกตาม session กดดูความจำและสายการแทนที่ | `/api/timeline` |
| กราฟ | SVG เขียนเอง (force layout) โหนดความจำ ไฟล์ และ session เส้น: แทนที่, ซ้ำ, ขัดกัน, ไฟล์/แผน/session เดียวกัน จำกัด 150 โหนด มีตัวกรองและรายการข้อความคู่กัน | `/api/graph` |
| สรุปงาน, นิสัย | คงเดิม | |

- การสร้างโหนดและเส้นเป็น pure function ใน `src/worker/lib/graph.js` มีเทส แยกไฟล์ UI ต่อแท็บเพื่อไม่ให้ `app.js` โตเกินไป

---

## Verification

ทุกเฟส: `node --test --test-timeout=30000` ผ่านทั้งชุด และไม่มี process ค้าง

| เฟส | ตรวจ end-to-end (HOME ชั่วคราว และ `LOCI_PORT` แยก ตาม P0 ข้อ 0) |
|---|---|
| P0 | curl: ไม่มี token → 403, Host ปลอม → 403, id ข้ามโปรเจกต์ → ไม่คืนข้อมูล, JSON เสีย → 400. event ที่ปลอม `[UserPrompt]` ไม่กลายเป็นคำสั่ง. hook ทุกตัวและ MCP (JSON-RPC ทาง stdin) ยังทำงาน รวมถึงตรวจว่า cwd ของ MCP ให้ slug ถูกโปรเจกต์ |
| P1 | migrate สำเนา DB จริง (1,441 แถว) จำนวนแถวเท่าเดิมและมี backup, `loci dedupe` แล้ว restore ได้, compress จริงหนึ่งรอบด้วยข้อมูลทดสอบ |
| P2 | migrate สำเนา DB, ลองคำค้นไทยและอังกฤษ จับเวลา, แก้/ลบแล้ว index ตาม |
| P3 | เปิด viewer ใน Chrome กับสำเนา DB ตรวจทุกแท็บ console ไม่มี error, screenshot, ticket ใช้ซ้ำไม่ได้ |

จบงาน: รายงานผลเทสจริง สิ่งที่ยังไม่ได้ยืนยัน และคำสั่งสำหรับ push กับอัปเดตตัวที่ติดตั้ง หลังอัปเดตต้องเปิด session ใหม่ เพราะ MCP server เก่าจะไม่ส่ง token

## นอกขอบเขต

- โปรเซสอื่นที่รันด้วยผู้ใช้เดียวกันอ่านไฟล์ token ได้อยู่แล้ว และการแย่งจองพอร์ตก่อน worker
- แจ้งผู้พัฒนา Vorssaint, รัน `loci reindex` กับข้อมูลจริง (ใช้โควตา สั่งเองได้)
