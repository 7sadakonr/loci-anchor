// Answers `/loci …` inside Claude Code, so the result is drawn as Loci's own
// row. The work itself is done in Node (src/hooks/answer-command.js): a hooks
// module has no Node APIs. Where this module is not loaded, the UserPromptSubmit
// hook answers the same commands.
import type { Register } from 'claude-code'

const VERBS = ['find', 'memory', 'show', 'edit', 'rm', 'restore', 'resolve', 'dedupe', 'status', 'compress', 'reindex', 'ui', 'prefs', 'add', 'ok', 'no', 'learn']
const COMMANDS = ['loci-anchor:loci', ...VERBS.map(verb => `loci-anchor:${verb}`)]

// Claude Code puts the plugin's name before a mod's text; the header says it.
const NAMED = /^loci-anchor: /

export const register: Register = on => {
  on('command.run', { command: COMMANDS }, async ($, e, next) => {
    let answered: { handled?: boolean; text?: string }
    try {
      const ran = await $.process.run(['node', `${$.plugin.root}/src/hooks/answer-command.js`], {
        stdin: JSON.stringify({ prompt: `/${e.command} ${e.args}`.trim(), session_id: await $.session.id().catch(() => undefined) }),
      })
      answered = JSON.parse(ran.stdout)
    } catch {
      return next(e)
    }
    // A question after `/loci` belongs to the recall skill.
    if (!answered.handled) return next(e)

    return { text: answered.text, isTextDisplayOnly: true }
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
