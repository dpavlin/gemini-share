const { execSync, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const EXT_DIR = path.join(__dirname, '..');
const TEST_ROOT = path.join(os.tmpdir(), `gemini-share-test-${Date.now()}`);
const TEST_CWD = path.join(TEST_ROOT, 'cwd');
const TEST_SHARE_ROOT = path.join(TEST_ROOT, 'share');

// Ensure isolated test dirs exist
fs.mkdirSync(TEST_CWD, { recursive: true });
fs.mkdirSync(TEST_SHARE_ROOT, { recursive: true });

function runHook(input) {
  const indexFile = path.join(EXT_DIR, 'index.js');
  const result = spawnSync('node', [indexFile], {
    input: JSON.stringify(input),
    encoding: 'utf8',
    env: { ...process.env, GEMINI_SHARE_ROOT: TEST_SHARE_ROOT }
  });

  try {
    return {
      json: JSON.parse(result.stdout),
      notifications: result.stderr
    };
  } catch (e) {
    console.error('Failed to parse hook output:', result.stdout);
    console.error('Stderr:', result.stderr);
    throw e;
  }
}

function cleanup() {
  console.log('--- Cleaning up test artifacts ---');
  fs.rmSync(TEST_ROOT, { recursive: true, force: true });
}

function test() {
  const SESSION_NAME = `node-${Date.now()}`;
  const TARGET_NAME = `target-${Date.now()}`;

  console.log('--- 1. Regression: hooks.json Schema ---');
  const hooksJson = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'hooks', 'hooks.json'), 'utf8'));
  if (hooksJson.hooks && typeof hooksJson.hooks === 'object') {
    console.log('PASS: hooks.json has correct top-level "hooks" object.');
  } else {
    throw new Error('FAIL: hooks.json is missing mandatory top-level "hooks" object!');
  }

  const syntaxes = ['/share', '/share:'];

  for (const syn of syntaxes) {
    console.log(`--- 2. Testing ${syn} register (Isolated) ---`);
    const regInput = {
      hook_event_name: 'BeforeAgent',
      cwd: TEST_CWD,
      prompt: `${syn} register ${SESSION_NAME}`
    };
    const { json: regOutput, notifications: regNote } = runHook(regInput);
    if (regOutput.decision === "deny" && regOutput.systemMessage.includes(SESSION_NAME) && regNote.includes('Registered')) {
      console.log(`PASS: ${syn} register intercepted correctly with notification.`);
    } else {
      throw new Error(`FAIL: ${syn} register failed.`);
    }

    console.log(`--- 3. Testing ${syn} ask (Prompt Expansion) ---`);
    const askInput = {
      hook_event_name: 'BeforeAgent',
      cwd: TEST_CWD,
      prompt: `${syn} ask ${TARGET_NAME} how is it?`
    };
    const { json: askOutput, notifications: askNote } = runHook(askInput);
    if (askOutput.decision === "allow" && askNote.includes('Expanding')) {
      console.log(`PASS: ${syn} ask correctly expanded with notification.`);
    } else {
      throw new Error(`FAIL: ${syn} ask failed expansion.`);
    }

    console.log(`--- 4. Testing ${syn} list (Local-Only) ---`);
    const listInput = {
      hook_event_name: 'BeforeAgent',
      cwd: TEST_CWD,
      prompt: `${syn} list`
    };
    const { json: listOutput } = runHook(listInput);
    if (listOutput.decision === "deny" && listOutput.systemMessage.includes(SESSION_NAME)) {
      console.log(`PASS: ${syn} list intercepted locally.`);
    } else {
      throw new Error(`FAIL: ${syn} list failed interception.`);
    }
  }

  console.log('--- 5. Testing AfterAgent (Whole Response Delivery) ---');
  const afterInput = {
    hook_event_name: 'AfterAgent',
    cwd: TEST_CWD,
    prompt: `/share ask ${TARGET_NAME} what is up?`,
    prompt_response: 'Detailed question text here.'
  };
  const { json: afterOutput, notifications: afterNote } = runHook(afterInput);
  const qDir = path.join(TEST_SHARE_ROOT, TARGET_NAME, 'questions');
  const files = fs.readdirSync(qDir).filter(f => f.endsWith('.md'));
  const qContent = fs.readFileSync(path.join(qDir, files[0]), 'utf8');
  
  if (qContent === afterInput.prompt_response && afterNote.includes('shipped')) {
    console.log('PASS: Whole response delivered with notification.');
  } else {
    throw new Error('FAIL: AfterAgent whole-response delivery failed.');
  }

  console.log('--- 6. Testing Answering Archival (Move to questions.done) ---');
  const mockQFile = 'from-requester-12345.md';
  const myQDir = path.join(TEST_SHARE_ROOT, SESSION_NAME, 'questions');
  if (!fs.existsSync(myQDir)) fs.mkdirSync(myQDir, { recursive: true });
  fs.writeFileSync(path.join(myQDir, mockQFile), 'What is 2+2?');

  const ansInput = {
    hook_event_name: 'AfterAgent',
    cwd: TEST_CWD,
    prompt: 'Any prompt',
    prompt_response: `Sure! <SHARE_ANSWER sender_file="${mockQFile}">It is 4.</SHARE_ANSWER>`
  };
  const { notifications: ansNote } = runHook(ansInput);

  if (fs.existsSync(path.join(TEST_SHARE_ROOT, SESSION_NAME, 'questions.done', mockQFile)) && ansNote.includes('back')) {
    console.log('PASS: Answered question moved to questions.done with notification.');
  } else {
    throw new Error('FAIL: Answered question was not archived.');
  }

  console.log('--- 7. Testing Proactive Answer Notification ---');
  const myADir = path.join(TEST_SHARE_ROOT, SESSION_NAME, 'answers');
  if (!fs.existsSync(myADir)) fs.mkdirSync(myADir, { recursive: true });
  const notifyAFile = 'from-target-999.md';
  fs.writeFileSync(path.join(myADir, notifyAFile), 'I have the answer.');

  const alertInput = {
    hook_event_name: 'BeforeAgent',
    cwd: TEST_CWD,
    prompt: 'Check my status'
  };
  const { json: alertJson, notifications: alertNote } = runHook(alertInput);
  if (alertJson.systemMessage.includes('waiting') && alertNote.includes('waiting')) {
    console.log('PASS: Proactive notification verified in JSON and stderr.');
  } else {
    throw new Error('FAIL: Proactive notification missing.');
  }

  console.log('--- 8. Testing Receive Answer & Archival ---');
  const recvInput = {
    hook_event_name: 'BeforeAgent',
    cwd: TEST_CWD,
    prompt: '/share receive'
  };
  const { json: recvOutput, notifications: recvNote } = runHook(recvInput);
  if (recvOutput.hookSpecificOutput.additionalContext.includes('I have the answer') && 
      fs.existsSync(path.join(TEST_SHARE_ROOT, SESSION_NAME, 'answers.done', notifyAFile))) {
    console.log('PASS: Answer received, injected, and archived.');
  } else {
    throw new Error('FAIL: Answer reception or archival failed.');
  }

  console.log('--- 9. Testing Smart /share (Auto-Detect Answer) ---');
  const smartQFile = 'from-requester-smart.md';
  const myQDirSmart = path.join(TEST_SHARE_ROOT, SESSION_NAME, 'questions');
  fs.writeFileSync(path.join(myQDirSmart, smartQFile), 'Smart question?');

  const smartQInput = {
    hook_event_name: 'BeforeAgent',
    cwd: TEST_CWD,
    prompt: '/share'
  };
  const { json: smartQOutput } = runHook(smartQInput);
  if (smartQOutput.hookSpecificOutput && smartQOutput.hookSpecificOutput.additionalContext.includes('Smart question')) {
    console.log('PASS: Smart /share auto-detected question.');
  } else {
    throw new Error('FAIL: Smart /share failed to detect question.');
  }

  console.log('--- 10. Testing Smart /share (Auto-Detect Receive) ---');
  if (fs.existsSync(path.join(myQDirSmart, smartQFile))) fs.unlinkSync(path.join(myQDirSmart, smartQFile));
  const smartAFile = 'reply-smart.md';
  fs.writeFileSync(path.join(myADir, smartAFile), 'Smart answer.');

  const { json: smartAOutput } = runHook(smartQInput);
  if (smartAOutput.hookSpecificOutput.additionalContext.includes('Smart answer')) {
    console.log('PASS: Smart /share auto-detected answer.');
  } else {
    throw new Error('FAIL: Smart /share failed to detect answer.');
  }

  console.log('--- 11. Testing Smart /share (Empty State) ---');
  const doneADir = path.join(TEST_SHARE_ROOT, SESSION_NAME, 'answers.done');
  if (fs.existsSync(path.join(doneADir, smartAFile))) fs.unlinkSync(path.join(doneADir, smartAFile));
  if (fs.existsSync(path.join(myADir, smartAFile))) fs.unlinkSync(path.join(myADir, smartAFile));

  const { json: emptyOutput } = runHook(smartQInput);
  if (emptyOutput.decision === "deny" && emptyOutput.systemMessage.includes('Nothing to do')) {
    console.log('PASS: Smart /share handled empty mailbox correctly.');
  } else {
    throw new Error('FAIL: Smart /share empty state failed.');
  }

  console.log('--- 12. Testing Invalid /share command ---');
  const invalidInput = {
    hook_event_name: 'BeforeAgent',
    cwd: TEST_CWD,
    prompt: '/share gibberish'
  };
  const { json: invalidOutput } = runHook(invalidInput);
  if (invalidOutput.decision === "deny" && invalidOutput.systemMessage.includes('Invalid /share command')) {
    console.log('PASS: Invalid command blocked correctly.');
  } else {
    throw new Error('FAIL: Invalid command was not blocked.');
  }

  console.log('--- 13. Regression: Unregistered Session Errors ---');
  const unregisteredCWD = path.join(TEST_ROOT, 'unreg');
  fs.mkdirSync(unregisteredCWD, { recursive: true });
  const unregInput = {
    hook_event_name: 'BeforeAgent',
    cwd: unregisteredCWD,
    prompt: '/share ask some-target what is up?'
  };
  const { json: unregOutput } = runHook(unregInput);
  if (unregOutput.decision === "deny" && unregOutput.systemMessage.includes('not registered')) {
    console.log('PASS: Unregistered session blocked correctly.');
  } else {
    throw new Error('FAIL: Unregistered session was not blocked.');
  }

  console.log('\n✨ ALL 14 REGRESSION AND NOTIFICATION TESTS PASSED ✨');
}

try {
  test();
} catch (e) {
  console.error('\n❌ TEST FAILED!');
  console.error(e.message);
  process.exit(1);
} finally {
  cleanup();
}
