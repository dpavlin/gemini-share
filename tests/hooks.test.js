const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const EXT_DIR = path.join(__dirname, '..');
const SHARE_ROOT = path.join(os.homedir(), '.gemini', 'share');

function runHook(input) {
  const indexFile = path.join(EXT_DIR, 'index.js');
  const result = execSync(`node ${indexFile}`, {
    input: JSON.stringify(input),
    encoding: 'utf8'
  });
  return JSON.parse(result);
}

function test() {
  const TEST_CWD = path.join(os.tmpdir(), 'gemini-test-cwd');
  if (!fs.existsSync(TEST_CWD)) fs.mkdirSync(TEST_CWD, { recursive: true });

  console.log('--- 1. Regression: hooks.json Schema ---');
  const hooksJson = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'hooks', 'hooks.json'), 'utf8'));
  if (hooksJson.hooks && typeof hooksJson.hooks === 'object') {
    console.log('PASS: hooks.json has correct top-level "hooks" object.');
  } else {
    throw new Error('FAIL: hooks.json is missing mandatory top-level "hooks" object!');
  }

  const syntaxes = ['/share', '/share:'];

  for (const syn of syntaxes) {
    console.log(`--- 2. Testing ${syn} register (Local-Only) ---`);
    const regInput = {
      hook_event_name: 'BeforeAgent',
      cwd: TEST_CWD,
      prompt: `${syn} register meraki`
    };
    const regOutput = runHook(regInput);
    if (regOutput.decision === "deny" && regOutput.systemMessage.includes('registered')) {
      console.log(`PASS: ${syn} register intercepted locally.`);
    } else {
      throw new Error(`FAIL: ${syn} register failed interception.`);
    }

    console.log(`--- 3. Testing ${syn} ask (Prompt Expansion) ---`);
    const askInput = {
      hook_event_name: 'BeforeAgent',
      cwd: TEST_CWD,
      prompt: `${syn} ask target how is it?`
    };
    const askOutput = runHook(askInput);
    if (askOutput.decision === "allow" && 
        askOutput.systemMessage.includes('Expanding') && 
        askOutput.hookSpecificOutput.additionalContext.includes('formulate a high-quality')) {
      console.log(`PASS: ${syn} ask correctly expanded.`);
    } else {
      throw new Error(`FAIL: ${syn} ask failed expansion.`);
    }

    console.log(`--- 4. Testing ${syn} list (Local-Only) ---`);
    const listInput = {
      hook_event_name: 'BeforeAgent',
      cwd: TEST_CWD,
      prompt: `${syn} list`
    };
    const listOutput = runHook(listInput);
    if (listOutput.decision === "deny" && listOutput.systemMessage.includes('Current Shared Sessions')) {
      console.log(`PASS: ${syn} list intercepted locally.`);
    } else {
      throw new Error(`FAIL: ${syn} list failed interception.`);
    }
  }

  console.log('--- 5. Testing AfterAgent (Whole Response Delivery) ---');
  const afterInput = {
    hook_event_name: 'AfterAgent',
    cwd: TEST_CWD,
    prompt: '/share ask test-target what is up?',
    prompt_response: 'I have some context. Here is the detailed question.'
  };
  const afterOutput = runHook(afterInput);
  // console.log('DEBUG afterOutput:', JSON.stringify(afterOutput));
  const qDir = path.join(SHARE_ROOT, 'test-target', 'questions');
  const files = fs.readdirSync(qDir);
  const qContent = fs.readFileSync(path.join(qDir, files[0]), 'utf8');
  
  if (qContent === afterInput.prompt_response && afterOutput.systemMessage && afterOutput.systemMessage.includes('shipped')) {
    console.log('PASS: Whole response delivered as question.');
  } else {
    console.log('DEBUG qContent:', qContent);
    console.log('DEBUG afterOutput:', afterOutput);
    throw new Error('FAIL: AfterAgent whole-response delivery failed.');
  }

  console.log('--- 6. Regression: Unregistered Session Errors ---');
  const unregisteredCWD = path.join(os.tmpdir(), 'gemini-unregistered-cwd');
  if (!fs.existsSync(unregisteredCWD)) fs.mkdirSync(unregisteredCWD, { recursive: true });
  // Ensure no share.name exists
  if (fs.existsSync(path.join(unregisteredCWD, '.gemini', 'share.name'))) {
    fs.unlinkSync(path.join(unregisteredCWD, '.gemini', 'share.name'));
  }

  const unregisteredInput = {
    hook_event_name: 'BeforeAgent',
    cwd: unregisteredCWD,
    prompt: '/share ask some-target what is up?'
  };
  const unregisteredOutput = runHook(unregisteredInput);
  if (unregisteredOutput.decision === "deny" && unregisteredOutput.systemMessage.includes('not registered')) {
    console.log('PASS: Unregistered ask blocked correctly.');
  } else {
    throw new Error('FAIL: Unregistered ask was not blocked.');
  }

  const unregisteredAnsInput = {
    hook_event_name: 'BeforeAgent',
    cwd: unregisteredCWD,
    prompt: '/share answer'
  };
  const unregisteredAnsOutput = runHook(unregisteredAnsInput);
  if (unregisteredAnsOutput.decision === "deny" && unregisteredAnsOutput.systemMessage.includes('not registered')) {
    console.log('PASS: Unregistered answer blocked correctly.');
  } else {
    throw new Error('FAIL: Unregistered answer was not blocked.');
  }

  console.log('\n✨ ALL REGRESSION TESTS PASSED ✨');
}

try {
  test();
} catch (e) {
  console.error('\n❌ REGRESSION TEST FAILED!');
  console.error(e.message);
  process.exit(1);
}
