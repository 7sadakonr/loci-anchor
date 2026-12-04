import { expect, test } from 'claude-code/testing'

const ran = (stdout: string) => ({
  value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
})
const typed = (command: string, args: string) => ({
  command,
  args,
  origin: { kind: 'composer' },
  presentation: { isFullscreen: false, columns: 80 },
})

test('a loci command is answered here and kept from the model', async ($, on) => {
  let sent: string | undefined
  on('session.id', () => ({ value: 'abc-1' }))
  on('process.run', (_, e) => {
    sent = e.init?.stdin
    return ran('{"handled":true,"text":"worker: up"}')
  })

  const out = await $.command.run(typed('loci-anchor:loci', 'status') as never)

  expect(out.text).toBe('worker: up')
  expect(out.isTextDisplayOnly).toBe(true)
  expect(sent).toBe('{"prompt":"/loci-anchor:loci status","session_id":"abc-1"}')
  await $.command.run(typed('loci-learn', 'on') as never)
  expect(sent).toBe('{"prompt":"/loci-learn on","session_id":"abc-1"}')
})

test('a session with no id to give still has its command answered', async ($, on) => {
  let sent: string | undefined
  on('session.id', () => {
    throw new Error('no session')
  })
  on('process.run', (_, e) => {
    sent = e.init?.stdin
    return ran('{"handled":true,"text":"worker: up"}')
  })

  expect((await $.command.run(typed('loci-status', '') as never)).text).toBe('worker: up')
  expect(sent).toBe('{"prompt":"/loci-status"}')
})

test('a question, or a failed run, goes on to Claude Code', async ($, on) => {
  let stdout = '{"handled":false}'
  on('session.id', () => ({ value: 'abc-1' }))
  on('process.run', () => ran(stdout))
  on('command.run', () => ({ text: 'beneath' }))

  expect((await $.command.run(typed('loci-anchor:loci', 'why?') as never)).text).toBe('beneath')
  stdout = ''
  expect((await $.command.run(typed('loci-anchor:loci', 'status') as never)).text).toBe('beneath')
})

test('the answer is drawn under the Loci header', async $ => {
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({
      plugin: 'loci-anchor',
      surface,
      component: 'CommandOutput',
      props: { command: 'loci-anchor:loci', args: 'ui', text: 'loci-anchor: ✓ Opened\n  (works once)', isErrored: false },
    } as never)

    expect(await ui.find({ type: 'Text', text: /Loci Anchor/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Opened/ })).toBeDefined()
    // Claude Code puts the plugin's name before a mod's text; the header says it.
    expect(await ui.find({ type: 'Text', text: /loci-anchor:/ })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /^✓$/ })).toBeDefined()
    await ui.unmount()
  }
})

const VERBS = ['add', 'compress', 'dedupe', 'edit', 'find', 'learn', 'memory', 'no', 'ok', 'prefs', 'reindex', 'resolve', 'restore', 'rm', 'show', 'status', 'ui']

test('every command is registered as /loci-…, to run while a turn is in flight', async ($, on) => {
  const specs: { name: string; immediate?: boolean; argumentHint?: string }[] = []
  on('command.register', (_, e) => {
    specs.push(e as never)
    return { value: { command: (e as never as { name: string }).name } } as never
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }) as never)

  await $.session.start({ cwd: '/tmp/project', source: 'startup' } as never)

  expect(specs.map(s => s.name).sort().join()).toBe(VERBS.map(v => `loci-${v}`).join())
  expect(specs.every(s => s.immediate === true)).toBe(true)
  expect(specs.find(s => s.name === 'loci-find')?.argumentHint).toBe('<words>')
})

test('/loci-ui is answered as loci ui, for the person alone', async ($, on) => {
  let sent: string | undefined
  on('session.id', () => ({ value: 'abc-1' }))
  on('process.run', (_, e) => {
    sent = e.init?.stdin
    return ran('{"handled":true,"text":"✓ Opened"}')
  })

  const out = await $.command.run(typed('loci-ui', '') as never)

  expect(sent).toBe('{"prompt":"/loci-ui","session_id":"abc-1"}')
  expect(out.text).toMatch(/^✓ Opened/)
  expect(out.isTextDisplayOnly).toBe(true)
})

// What a command answers mid-turn can stay in the model's requests.
test('/loci-ui leaves the sign-in link out once the browser has been started', async ($, on) => {
  let stdout = JSON.stringify({ handled: true, text: '✓ Opened the Loci viewer in your browser\n  http://127.0.0.1:1/#t=secret' })
  on('session.id', () => ({ value: 'abc-1' }))
  on('process.run', () => ran(stdout))

  const out = await $.command.run(typed('loci-ui', '') as never)
  expect(out.text).toMatch(/^✓ Opened the Loci viewer in your browser/)
  expect(out.text).not.toMatch(/secret/)
  expect(out.text).toMatch(/run loci ui/)

  // With no browser to start, the link is the only way in.
  stdout = JSON.stringify({ handled: true, text: 'Loci viewer: http://127.0.0.1:1/#t=secret' })
  expect((await $.command.run(typed('loci-ui', '') as never)).text).toMatch(/secret/)
})

test('a /loci-… command says so when it cannot run, without reaching the model', async ($, on) => {
  on('session.id', () => ({ value: 'abc-1' }))
  on('process.run', () => ran(''))

  const out = await $.command.run(typed('loci-ui', '') as never)

  expect(out.text).toMatch(/could not run/)
  expect(out.isTextDisplayOnly).toBe(true)
})

test('the /loci-ui answer is drawn under the Loci header too', async $ => {
  const ui = await $.ui.mount({
    plugin: 'loci-anchor',
    surface: 'terminal',
    component: 'CommandOutput',
    props: { command: 'loci-ui', args: '', text: 'loci-anchor: ✓ Opened', isErrored: false },
  } as never)

  expect(await ui.find({ type: 'Text', text: /Loci Anchor/ })).toBeDefined()
  await ui.unmount()
})
