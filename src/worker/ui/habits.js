// The habits tab: how Claude should behave, shared by every project.
function habitItem(p) {
  const decide = (status) => async () => {
    try { await api('/prefs/decide', { id: p.id, status }); await loadHabits(); } catch (e) { fail(e); }
  };
  const row = el('div', { className: 'row' });
  if (p.status !== 'approved') row.append(button('ใช้นิสัยนี้', decide('approved'), p.status === 'rejected' ? 'act' : 'act primary'));
  if (p.status !== 'rejected') row.append(button(p.status === 'approved' ? 'เลิกใช้' : 'ไม่ใช้', decide('rejected')));
  row.append(confirmButton('ลบ', async () => { await api('/prefs/remove', { id: p.id }); await loadHabits(); }));
  const meta = el('div', { className: 'meta' });
  if (p.sessions) meta.append(el('span', { textContent: `เห็นใน ${p.sessions} รอบ` }));
  if (p.explicit) meta.append(el('span', { textContent: 'คุณสั่งไว้เอง' }));
  meta.append(el('span', { textContent: `p${p.id}` }));
  return el('li', { className: 'habit' }, el('p', { className: 'text', textContent: p.text }), el('div', { className: 'foot' }, meta, row));
}

async function loadHabits() {
  const stale = latest('habits');
  const { learning, preferences } = await api('/prefs');
  if (stale()) return;
  const toggle = button(learning ? 'ปิดการเรียนรู้' : 'เปิดการเรียนรู้', async () => {
    try { await api('/learning', { on: !learning }); await loadHabits(); } catch (e) { fail(e); }
  });
  const panel = el('div', { className: 'learning' },
    el('p', {}, el('strong', { textContent: learning ? 'การเรียนรู้เปิดอยู่' : 'การเรียนรู้ปิดอยู่' }),
      el('span', { textContent: learning ? 'Loci สังเกตว่าคุณอยากให้ Claude ทำตัวยังไง แล้วเสนอมาให้ตัดสิน' : 'Loci จะไม่เสนอนิสัยใหม่' })),
    toggle);

  const isPending = (p) => p.status !== 'approved' && p.status !== 'rejected';
  const groups = [
    ['รอคุณตัดสิน', preferences.filter(isPending)],
    ['ใช้อยู่', preferences.filter((p) => p.status === 'approved')],
    ['ไม่ใช้', preferences.filter((p) => p.status === 'rejected')],
  ].filter(([, list]) => list.length).map(([title, list]) => group(`${title} (${list.length})`, list.map(habitItem)));

  $('habitList').replaceChildren(panel, ...(groups.length ? groups : [empty('ยังไม่มีนิสัยที่เสนอให้ Claude')]));
}

TABS.habits = { hint: 'วิธีที่ Claude ควรทำตัวกับคุณ ใช้ร่วมกันทุกโปรเจกต์ เฉพาะข้อที่คุณกดใช้ โดยเริ่มในรอบถัดไป', load: loadHabits };
