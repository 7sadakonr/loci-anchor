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
  await $.command.run(typed('loci-anchor:learn', 'on') as never)
  expect(sent).toBe('{"prompt":"/loci-anchor:learn on","session_id":"abc-1"}')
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

  expect((await $.command.run(typed('loci-anchor:status', '') as never)).text).toBe('worker: up')
  expect(sent).toBe('{"prompt":"/loci-anchor:status"}')
})

test('a question, or a failed run, goes on to Claude Code', async ($, on) => {
  let stdout = '{"handled":false}'
  on('session.id', () => ({ value: 'abc-1' }))
  on('process.run', () => ran(stdout))
  on('command.run', () => ({ text: 'beneath' }))

  expect((await $.command.run(typed('loci-anchor:loci', 'why?') as never)).text).toBe('beneath')
  stdout = ''
  expect((await $.command.run(typed('loci-anchor:status', '') as never)).text).toBe('beneath')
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
