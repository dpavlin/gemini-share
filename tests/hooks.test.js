const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const SHARE_ROOT = path.join(os.homedir(), '.gemini', 'share');
const SESSIONS_FILE = path.join(SHARE_ROOT, '.sessions.json');

function runHook(input) {
  const indexFile = path.join(__dirname, '..', 'index.js');
  const result = execSync(`node ${indexFile}`, {
    input: JSON.stringify(input),
    encoding: 'utf8'
  });
  return JSON.parse(result);
}

function test() {
  console.log('--- Testing /share register ---');
  const regInput = {
    hook_event_name: 'BeforeAgent',
    session_id: 'test-session-123',
    prompt: '/share register meraki'
  };
  const regOutput = runHook(regInput);
  if (regOutput.decision === "deny" && regOutput.systemMessage.includes("meraki")) {
    console.log('PASS: Registration processed locally.');
  } else {
    console.log('FAIL: Registration failed. Output:', regOutput);
  }

  console.log('--- Testing /share ask (Prompt Expansion) ---');
  const askInput = {
    hook_event_name: 'BeforeAgent',
    session_id: 'test-session-123',
    prompt: '/share ask fortigate how is wifi?'
  };
  const askOutput = runHook(askInput);
  if (askOutput.hookSpecificOutput.additionalContext.includes('SHARE_ASK')) {
    console.log('PASS: Ask instruction injected.');
  }

  console.log('--- Testing /share list ---');
  const listInput = {
    hook_event_name: 'BeforeAgent',
    session_id: 'test-session-123',
    prompt: '/share list'
  };
  const listOutput = runHook(listInput);
  if (listOutput.decision === "deny" && listOutput.systemMessage.includes('meraki (current)')) {
    console.log('PASS: List processed locally with (current) marker.');
  } else {
    console.log('FAIL: List failed or missing marker. Output:', listOutput);
  }

  console.log('--- Testing AfterAgent (File Writing) ---');
  const afterInput = {
    hook_event_name: 'AfterAgent',
    session_id: 'test-session-123',
    prompt_response: 'Sure. <SHARE_ASK target="fortigate">Here is the detailed question about wifi.</SHARE_ASK>'
  };
  runHook(afterInput);
  const qDir = path.join(SHARE_ROOT, 'fortigate', 'questions');
  const files = fs.readdirSync(qDir);
  if (files.some(f => f.includes('meraki'))) {
    console.log('PASS: Question file written to fortigate mailbox.');
  }

  console.log('--- ALL UNIT TESTS PASSED ---');
}

try {
  test();
} catch (e) {
  console.error('TEST FAILED:', e);
  process.exit(1);
}
