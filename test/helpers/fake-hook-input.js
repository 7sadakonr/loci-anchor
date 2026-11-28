export function fakeHookInput(overrides = {}) {
  return {
    session_id: 'test-session',
    cwd: process.cwd(),
    hook_event_name: 'PostToolUse',
    tool_name: 'Edit',
    tool_output: '',
    ...overrides,
  };
}
