// Answers `/loci …` inside Claude Code, so the result is drawn as Loci's own
// row. The work itself is done in Node (src/hooks/answer-command.js): a hooks
// module has no Node APIs. Where this module is not loaded, the UserPromptSubmit
// hook answers the same commands.
import type { Register } from 'claude-code'

const VERBS = ['find', 'memory', 'show', 'edit', 'rm', 'restore', 'resolve', 'dedupe', 'status', 'compress', 'reindex', 'ui', 'prefs', 'add', 'ok', 'no', 'learn']
// `loci ui` again, as a command of this module's own: only those can run while
// a turn is in flight. Command files and skills wait for the turn to end.
const NOW = 'loci-ui'
const COMMANDS = [NOW, 'loci-anchor:loci', ...VERBS.map(verb => `loci-anchor:${verb}`)]

// Claude Code puts the plugin's name before a mod's text; the header says it.
const NAMED = /^loci-anchor: /

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    // A refused name costs this shortcut only; the session starts as usual.
    await $.command
      .register({ name: NOW, description: 'Open the Loci web page, also while Claude is working', immediate: true })
      .catch(() => undefined)
    return next(e)
  })

  on('command.run', { command: COMMANDS }, async ($, e, next) => {
    const command = e.command === NOW ? 'loci-anchor:ui' : e.command
    let answered: { handled?: boolean; text?: string }
    try {
      const ran = await $.process.run(['node', `${$.plugin.root}/src/hooks/answer-command.js`], {
        stdin: JSON.stringify({ prompt: `/${command} ${e.args}`.trim(), session_id: await $.session.id().catch(() => undefined) }),
      })
      answered = JSON.parse(ran.stdout)
    } catch {
      answered = {}
    }
    if (!answered.handled) {
      // Nothing lies beneath this module's own command.
      if (e.command === NOW) return { text: 'Loci could not run this command. See ~/.loci/logs/.', isTextDisplayOnly: true }
      // A question after `/loci` belongs to the recall skill.
      return next(e)
    }

    let text = answered.text
    // What a command answers mid-turn can stay in the model's requests, so the
    // sign-in link is left out unless it is the only way in.
    if (e.command === NOW && text?.startsWith('✓')) {
      text = `${text.split('\n')[0]}\n  (if nothing opened, run /loci-anchor:ui once Claude is done)`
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
