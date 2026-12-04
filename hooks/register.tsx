// Answers `/loci …` inside Claude Code, so the result is drawn as Loci's own
// row. The work itself is done in Node (src/hooks/answer-command.js): a hooks
// module has no Node APIs. Where this module is not loaded, the UserPromptSubmit
// hook answers the same commands.
import type { Register } from 'claude-code'

// The slash commands, `/loci-<verb>`. They are registered here rather than as
// files in commands/ because only a registered command can run while a turn is
// in flight.
const VERBS: Record<string, { description: string; argumentHint?: string }> = {
  help: { description: 'List the Loci commands' },
  memory: { description: 'Show the 20 newest memories' },
  find: { description: 'Search memory of this project, Thai or English', argumentHint: '<words>' },
  show: { description: 'Show the full text of a memory or habit', argumentHint: '<id>' },
  edit: { description: 'Replace the text of a memory or habit', argumentHint: '<id> <text>' },
  rm: { description: 'Delete memories or habits', argumentHint: '<id> [<id>…]' },
  restore: { description: 'Put a replaced or repeated memory back in use', argumentHint: '<id>' },
  resolve: { description: 'Settle an instruction waiting on an older one', argumentHint: '<id> new|old|both' },
  dedupe: { description: 'Set aside memories a newer one already says' },
  status: { description: 'Check the worker, pending events, and decisions waiting for you' },
  compress: { description: 'Turn pending events into memories now' },
  reindex: { description: 'Add search keywords to old memories (uses Claude quota)' },
  ui: { description: 'Open the web page of what Loci remembers, on this project' },
  prefs: { description: 'Show your working habits' },
  add: { description: 'Add a working habit', argumentHint: '<text>' },
  ok: { description: 'Approve a habit', argumentHint: '<p…>' },
  no: { description: 'Reject a habit so it is not proposed again', argumentHint: '<p…>' },
  learn: { description: 'Switch learning from your messages on or off', argumentHint: 'on|off' },
}
const OWN = Object.keys(VERBS).map(verb => `loci-${verb}`)
// The recall skill is also a way in: `/loci status`.
const COMMANDS = [...OWN, 'loci-anchor:loci']

// Claude Code puts the plugin's name before a mod's text; the header says it.
const NAMED = /^loci-anchor: /

export const register: Register = on => {
  // Whether Claude's own turn is running; a subagent's turns do not count.
  let isWorking = false
  on('turn.start', ($, e, next) => {
    if (e.agentId === undefined) isWorking = true
    return next(e)
  })
  on('turn.complete', ($, e, next) => {
    if (e.agentId === undefined) isWorking = false
    return next(e)
  })

  on('session.start', async ($, e, next) => {
    // A refused name costs that one command; the session starts as usual.
    await Promise.all(
      Object.entries(VERBS).map(([verb, spec]) =>
        $.command.register({ name: `loci-${verb}`, ...spec, immediate: true }).catch(() => undefined),
      ),
    )
    return next(e)
  })

  on('command.run', { command: COMMANDS }, async ($, e, next) => {
    let answered: { handled?: boolean; text?: string }
    try {
      const ran = await $.process.run(['node', `${$.plugin.root}/src/hooks/answer-command.js`], {
        stdin: JSON.stringify({ prompt: `/${e.command} ${e.args}`.trim(), session_id: await $.session.id().catch(() => undefined) }),
      })
      answered = JSON.parse(ran.stdout)
    } catch {
      answered = {}
    }
    if (!answered.handled) {
      // Nothing lies beneath this module's own commands.
      if (OWN.includes(e.command)) return { text: 'Loci could not run this command. See ~/.loci/logs/.', isTextDisplayOnly: true }
      // A question after `/loci` belongs to the recall skill.
      return next(e)
    }

    let text = answered.text
    // What a command answers mid-turn can stay in the model's requests, so the
    // sign-in link is left out during a turn unless it is the only way in.
    if (e.command === 'loci-ui' && text?.startsWith('✓') && isWorking) {
      text = `${text.split('\n')[0]}\n  (if nothing opened, run loci ui once Claude is done)`
    }
    return { text, isTextDisplayOnly: true }
  })

  on('ui.render', { component: 'CommandOutput', props: { command: COMMANDS } }, async ($, e, next) => {
    if (e.props.isErrored) return next(e)
    const { Box, Text } = $.ui.resolve(e)

    return (
      <Box flexDirection="column" paddingLeft={2}>
        <Text bold color="claude">⚓ Loci Anchor</Text>
        {e.props.text.replace(NAMED, '').split('\n').map(line => {
          if (line.startsWith('✓')) {
            return (
              <Text>
                <Text color="success">✓</Text>
                {line.slice(1)}
              </Text>
            )
          }
          const isHint = /^\s*(→|\()/.test(line)

          // An empty Text takes no row, so a blank line is drawn as a space.
          return <Text dimColor={isHint}>{line || ' '}</Text>
        })}
      </Box>
    )
  })
}
