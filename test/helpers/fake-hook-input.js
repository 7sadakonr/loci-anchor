export function fakeHookInput(overrides = {}) {
  return {
    session_id: 'test-session',
    cwd: process.cwd(),
    hook_event_name: 'PostToolUse',
    tool_name: 'Edit',
    // Real Claude Code PostToolUse payloads carry tool_input/tool_response,
    // not tool_output — see hooks/post-tool-use.js's buildPayload().
    tool_input: { file_path: '/tmp/fake.ts' },
    tool_response: { success: true },
    ...overrides,
  };
}
