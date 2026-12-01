# ให้ Loci ใช้ token เบื้องหลังน้อยลง (0.5.0)

## Context

Loci เรียก `claude -p` เบื้องหลังเพื่อย่อ event เป็นความจำและสรุป session ตัวเลขจาก transcript วันที่ 28-30 พ.ย. (มีรอบทดสอบปนอยู่เล็กน้อย):

| งาน | ครั้ง | input รวม cache | output |
|---|---|---|---|
| ย่อความจำ | 151 | ~4.4 ล้าน | ~154,000 |
| สรุป session | 59 | ~1.8 ล้าน | ~23,000 |

เฉลี่ยครั้งละ ~29,000 token ขณะที่ข้อมูลดิบทั้งฐานมีแค่ ~977,000 ตัวอักษร สาเหตุคือ

1. `src/worker/claude-cli.js` เรียก `claude -p` เปล่าๆ จึงโหลด system prompt, tools, MCP, plugins และ skills มาด้วย แถมใช้โมเดลตามค่าของผู้ใช้
2. เรียกบ่อย: ย่อทุก 5 event หรือว่าง 20 วินาที และสรุปทุกครั้งที่ Claude ตอบจบ (`Stop`)

**เป้าหมาย:** ลด token เบื้องหลังเกิน 85% (ค่าคาดการณ์ ต้องวัดจริงในขั้นที่ 1) โดยคุณภาพความจำและการค้นภาษาไทยไม่แย่ลง

**ไม่ทำรอบนี้:** context ที่ฉีดเข้าแชต, การตัด payload ของ event, schema ฐานข้อมูล, จังหวะของ habit learning

## Approaches

| ทาง | ได้ | เสีย | ผล |
|---|---|---|---|
| A. ลดต่อครั้งอย่างเดียว | แก้น้อย ความจำเร็วเท่าเดิม | ยังเรียกซ้ำบ่อย | ไม่เลือก |
| **B. ลดต่อครั้งและจำนวนครั้ง** | ประหยัดสุดในขอบเขตงานเบื้องหลัง | ความจำและสรุปขึ้นช้าลง | **คุณเลือก** |
| C. B และหด context ในแชต | แชตหลักเบาขึ้นเล็กน้อย | Claude เห็นประวัติน้อยลง | ไม่เลือก |

## Design

### ต่อครั้ง (`src/worker/claude-cli.js`)

`runClaude` ใส่ค่าเหล่านี้เป็นค่าเริ่มต้นให้ทุกการเรียก (ย่อ, สรุป, reindex, learn):

```
-p --safe-mode --tools "" --strict-mcp-config --disable-slash-commands
--no-session-persistence --model <LOCI_MODEL หรือ haiku> --system-prompt <ข้อความสั้นหนึ่งบรรทัด>
```

- ไม่ใช้ `--bare` เพราะอ่าน OAuth ไม่ได้
- CLI รุ่นเก่าที่ตอบ `unknown option` ให้ลองใหม่ด้วย `-p --no-session-persistence` ความจำจะได้ไม่หยุดทำงาน
- เพิ่ม timeout จาก 30 เป็น 90 วินาทีเพราะก้อนใหญ่ขึ้น
- ลบ `args: ['--no-session-persistence']` ที่ซ้ำใน `learn.js`
- Haiku เป็นข้อเสนอของผม ตั้ง `LOCI_MODEL=sonnet` เพื่อกลับไปใช้ตัวเดิมได้

### จำนวนครั้ง

- **ย่อความจำ** (`flush-scheduler.js`): ครบ 20 event (เท่า `MAX_BATCH_EVENTS`) หรือว่าง 5 นาที ให้ `FlushScheduler` รับ `{ idleMs, maxEvents }`
  - จำลองกับ event จริง 335 รายการ: กติกาเดิมได้ 147 ครั้ง (ใกล้ของจริง 151) กติกาใหม่ได้ 54 ครั้ง
- **สรุป session** (`routes/summarize.js`):
  - `/session/summarize` จาก `Stop` ยังตอบ 202 ทันที แต่ตั้งเวลาไว้ ถ้าว่าง 5 นาทีจึงสรุป ใช้ `FlushScheduler` ตัวที่สองแยกตาม session (สร้างใน `server.js` ถ้าไม่มีใน ctx ให้ทำทันที)
  - `/session/close` (`routes/close.js`) ยกเลิกตัวตั้งเวลา สรุปทันทีหลังตอบ แล้วค่อย learn เหมือนเดิม
  - แยก `summarizeSession()` ให้ทั้งสองทางใช้ จัดคิวต่อ session และข้ามถ้า prompt สรุปเหมือนครั้งก่อน (จำใน memory ของ worker การแก้หรือลบความจำยังทำให้สรุปใหม่)
- `loci compress` ยังทำทันที hooks ไม่ต้องแก้ แก้แค่ comment ใน `session-end.js`

### ผลข้างเคียงที่ยอมรับ

- ความจำใหม่ค้นเจอช้าสุดราว 5 นาที และ `loci status` จะเห็น pending มากขึ้น
- `/clear` หรือเปิด session ใหม่ทันที สรุปของ session ก่อนอาจยังไม่ทันขึ้นใน banner
- ถ้า worker ถูกปิดระหว่างรอ event ยังอยู่ในฐานและถูกย่อรอบถัดไป แต่สรุปของ session นั้นอาจค้างของเก่า

## ขั้นตอน

หลังอนุมัติ: บันทึก design นี้ที่ `docs/superpowers/specs/2026-12-01-token-savings-design.md`, commit บน branch `feat/token-savings` (แตกจาก `feat/slash-menu`) แล้วใช้ `superpowers:writing-plans` ทำแผนละเอียด จากนั้นทำแบบ TDD

1. **ลองของจริงก่อน** (ใช้ quota เล็กน้อย, สคริปต์อยู่ใน scratchpad, ตั้ง `LOCI_INTERNAL=1`): รัน prompt ย่อ 3 ก้อนและสรุป 1 อันจากข้อมูลจริงที่มีภาษาไทย ด้วย `--output-format json` เทียบ แบบเดิม / flags ใหม่+sonnet / flags ใหม่+haiku ดู token, เวลา, JSON อ่านได้, keyword ไทย, หัวข้อ `Next:` และ output จาก thinking ถ้า haiku แย่ชัดเจนหรือ flags ใช้ไม่ได้ จะกลับมาคุยก่อน
2. แก้ `claude-cli.js` พร้อม `test/worker/claude-cli.test.js`
3. แก้ scheduler, summarize, close, server พร้อม test ของแต่ละตัว
4. อัปเดต `README.md` (บรรทัดเรื่อง quota) และเลขเวอร์ชันเป็น 0.5.0 ทุกจุด

## Verification

- `node --test` ผ่านทั้งหมด และ `claude plugin validate .` ผ่าน
- รัน worker บนพอร์ตและสำเนาฐานข้อมูลแยก ส่ง event ครบ 20 แล้วเห็นความจำใหม่, เรียก `/session/close` แล้วได้สรุป, เรียกซ้ำแล้วไม่เกิดการเรียกโมเดลเพิ่ม
- รายงานตัวเลข token ก่อนหลังจากขั้นที่ 1 ตามที่วัดได้จริง

การติดตั้งทับตัวที่ใช้อยู่, push และ PR จะถามก่อน
