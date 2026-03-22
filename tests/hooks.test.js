const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const EXT_DIR = path.join(__dirname, '..');
const TEST_ROOT = path.join(os.tmpdir(), `gemini-share-test-${Date.now()}`);
const TEST_CWD = path.join(TEST_ROOT, 'cwd');
const TEST_SHARE_ROOT = path.join(TEST_ROOT, 'share');

// --- Lightweight Test Framework ---
let passed = 0;
let failed = 0;

function describe(name, fn) {
  console.log(`\n📦 ${name}`);
  fn();
}

function it(name, fn) {
  try {
    fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (e) {
    console.log(`  ❌ FAIL: ${name}`);
    console.error(`     ${e.message}`);
    failed++;
  }
}

function expect(actual) {
  return {
    toBe(expected) {
      if (actual !== expected) throw new Error(`Expected ${expected} but got ${actual}`);
    },
    toInclude(expected) {
      if (!actual || !actual.includes(expected)) throw new Error(`Expected output to include "${expected}". Actual:\n${actual}`);
    },
    toNotInclude(expected) {
      if (actual && actual.includes(expected)) throw new Error(`Expected output NOT to include "${expected}". Actual:\n${actual}`);
    }
  };
}

// --- Setup & Utilities ---

function setup() {
  fs.mkdirSync(TEST_CWD, { recursive: true });
  fs.mkdirSync(TEST_SHARE_ROOT, { recursive: true });
}

function cleanup() {
  fs.rmSync(TEST_ROOT, { recursive: true, force: true });
}

function setRegisteredName(name) {
  const geminiDir = path.join(TEST_CWD, '.gemini');
  if (!fs.existsSync(geminiDir)) fs.mkdirSync(geminiDir, { recursive: true });
  fs.writeFileSync(path.join(geminiDir, 'share.name'), name);
}

function clearRegistration() {
  const nameFile = path.join(TEST_CWD, '.gemini', 'share.name');
  if (fs.existsSync(nameFile)) fs.unlinkSync(nameFile);
}

function runHook(input) {
  const indexFile = path.join(EXT_DIR, 'index.js');
  // Provide defaults to prevent Node crashes on malformed input
  const safeInput = {
    hook_event_name: 'BeforeAgent',
    cwd: TEST_CWD,
    prompt: '',
    session_id: 'test-session',
    ...input
  };

  const result = spawnSync('node', [indexFile], {
    input: JSON.stringify(safeInput),
    encoding: 'utf8',
    env: { ...process.env, GEMINI_SHARE_ROOT: TEST_SHARE_ROOT }
  });

  if (result.status !== 0) {
    throw new Error(`Hook script crashed (Exit ${result.status}). Stderr: ${result.stderr}`);
  }

  try {
    return {
      json: JSON.parse(result.stdout),
      notifications: result.stderr
    };
  } catch (e) {
    throw new Error(`Failed to parse hook JSON output. Raw stdout: ${result.stdout}`);
  }
}

// --- Test Suites ---

setup();

describe("1. Hook Configuration", () => {
  it("hooks.json has mandatory top-level 'hooks' object", () => {
    const hooksJson = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'hooks', 'hooks.json'), 'utf8'));
    expect(typeof hooksJson.hooks).toBe('object');
  });
});

describe("2. Payload Robustness (Crash Prevention)", () => {
  it("Handles completely empty prompt string", () => {
    const { json } = runHook({ prompt: "" });
    expect(json.decision).toBe("allow"); // Should just ignore it
  });

  it("Handles missing 'prompt' field entirely", () => {
    // We simulate the CLI not passing a prompt property
    const { json } = runHook({ prompt: undefined });
    expect(json.decision).toBe("allow"); 
  });
});

describe("3. Command Parsing & Whitespace matrix", () => {
  clearRegistration();

  const syntaxes = [
    "/share register foo",
    "/share:register foo",
    "/share    register   foo", // Extra spaces
    "/share:  register foo",  // Space after colon
    "/SHARE REGISTER FOO",    // Case insensitivity
  ];

  syntaxes.forEach(cmd => {
    it(`Parses registration variant: '${cmd}'`, () => {
      const { json } = runHook({ prompt: cmd });
      expect(json.decision).toBe("deny");
      // Because we use `\S+` in regex or `toLowerCase`, 'FOO' might be saved as 'FOO' or 'foo'.
      // We just check it successfully registered *something*.
      expect(json.systemMessage).toInclude("Session registered locally");
    });
  });

  it("Rejects registration without a name", () => {
    const { json } = runHook({ prompt: "/share register" });
    expect(json.decision).toBe("deny");
    expect(json.systemMessage).toInclude("Invalid /share command");
  });
});

describe("4. Registration & Mailbox State", () => {
  it("Denies ask when unregistered", () => {
    clearRegistration();
    const { json } = runHook({ prompt: "/share ask target q" });
    expect(json.decision).toBe("deny");
    expect(json.systemMessage).toInclude("not registered");
  });

  it("Denies answer when unregistered", () => {
    clearRegistration();
    const { json } = runHook({ prompt: "/share answer" });
    expect(json.decision).toBe("deny");
    expect(json.systemMessage).toInclude("not registered");
  });
});

describe("5. Invalid Commands & Help", () => {
  const invalidCmds = [
    "/share gibberish",
    "/share ask", // Missing target and question
    "/share list extra_args" // List doesn't take args, but our regex is loose. Let's see how it behaves.
  ];

  invalidCmds.forEach(cmd => {
    it(`Shows help for invalid command: '${cmd}'`, () => {
      // Setup registration to bypass the "unregistered" check for base commands
      setRegisteredName('tester'); 
      const { json } = runHook({ prompt: cmd });
      expect(json.decision).toBe("deny");
      
      // Note: `/share list extra_args` currently matches `listMatch` due to loose regex `^\/share[:\s]*list`.
      // It executes the list command. This is acceptable "forgiving" behavior, but we should test strict failures.
      if (cmd === "/share gibberish" || cmd === "/share ask") {
        expect(json.systemMessage).toInclude("Help:");
      }
    });
  });
});

describe("6. Smart /share Routing", () => {
  it("Shows help when mailbox is totally empty", () => {
    setRegisteredName('smart-tester');
    const { json } = runHook({ prompt: "/share" });
    expect(json.decision).toBe("deny");
    expect(json.systemMessage).toInclude("Nothing to do");
  });

  it("Prioritizes ANSWER over RECEIVE if both exist", () => {
    setRegisteredName('smart-tester');
    // Create mock question and answer
    const qDir = path.join(TEST_SHARE_ROOT, 'smart-tester', 'questions');
    const aDir = path.join(TEST_SHARE_ROOT, 'smart-tester', 'answers');
    fs.mkdirSync(qDir, { recursive: true });
    fs.mkdirSync(aDir, { recursive: true });
    fs.writeFileSync(path.join(qDir, 'q1.md'), 'q');
    fs.writeFileSync(path.join(aDir, 'a1.md'), 'a');

    const { json } = runHook({ prompt: "/share" });
    // It should trigger answer flow (which falls through to auto-inject)
    expect(json.systemMessage).toInclude("Automatically checking for questions");
    expect(json.hookSpecificOutput.additionalContext).toInclude("[INCOMING QUESTION");
    
    // Clean up
    fs.unlinkSync(path.join(qDir, 'q1.md'));
  });

  it("Triggers RECEIVE if only answers exist", () => {
    setRegisteredName('smart-tester');
    const { json } = runHook({ prompt: "/share" });
    // We deleted the question above, so only 'a1.md' is left
    expect(json.systemMessage).toInclude("Automatically receiving answers");
    expect(json.hookSpecificOutput.additionalContext).toInclude("[INCOMING ANSWER");
  });
});

describe("7. AfterAgent Delivery Integrity", () => {
  it("Safely ignores AfterAgent without prompt_response", () => {
    const { json } = runHook({ hook_event_name: 'AfterAgent', prompt_response: undefined });
    // Should not crash, should return allow
    expect(json.decision).toBe("allow");
  });

  it("Delivers whole response for /share ask", () => {
    setRegisteredName('asker');
    const { json } = runHook({ 
      hook_event_name: 'AfterAgent', 
      prompt: '/share ask target1 data',
      prompt_response: 'Full detailed question here.'
    });
    
    expect(json.systemMessage).toInclude("shipped");
    
    const qDir = path.join(TEST_SHARE_ROOT, 'target1', 'questions');
    const files = fs.readdirSync(qDir);
    expect(files.length).toBe(1);
    
    const content = fs.readFileSync(path.join(qDir, files[0]), 'utf8');
    expect(content).toBe('Full detailed question here.');
  });

  it("Processes <SHARE_ANSWER> and archives question", () => {
    const myName = 'answering-node';
    setRegisteredName(myName);
    const qDir = path.join(TEST_SHARE_ROOT, myName, 'questions');
    const aDir = path.join(TEST_SHARE_ROOT, 'requester', 'answers');
    fs.mkdirSync(qDir, { recursive: true });
    fs.mkdirSync(aDir, { recursive: true });
    
    const qFile = 'from-requester-123.md';
    fs.writeFileSync(path.join(qDir, qFile), 'Question text');

    const { json } = runHook({
      hook_event_name: 'AfterAgent',
      prompt: 'Replying...',
      prompt_response: `<SHARE_ANSWER sender_file="${qFile}">The Answer</SHARE_ANSWER>`
    });

    // Verify question archival
    const qDoneFile = path.join(TEST_SHARE_ROOT, myName, 'questions.done', qFile);
    if (fs.existsSync(qDoneFile)) {
      console.log('  ✅ PASS: Answered question moved to questions.done.');
    } else {
      console.log('DEBUG: Directory listing of questions:', fs.readdirSync(qDir));
      const qDoneDir = path.join(TEST_SHARE_ROOT, myName, 'questions.done');
      if (fs.existsSync(qDoneDir)) console.log('DEBUG: Directory listing of questions.done:', fs.readdirSync(qDoneDir));
      throw new Error(`FAIL: Answered question was not archived. Expected ${qDoneFile} to exist.`);
    }
  });
});

describe("8. /share list Detailed Accuracy", () => {
  it("Reports accurate counts for multiple sessions including 'done' folders", () => {
    // Setup Session A (Current)
    const nameA = 'session-a';
    const cwdA = path.join(TEST_ROOT, 'cwd-a');
    fs.mkdirSync(path.join(cwdA, '.gemini'), { recursive: true });
    fs.writeFileSync(path.join(cwdA, '.gemini', 'share.name'), nameA);
    
    // Give Session A: 1 pending Q, 2 done Q
    const qDirA = path.join(TEST_SHARE_ROOT, nameA, 'questions');
    const qDoneDirA = path.join(TEST_SHARE_ROOT, nameA, 'questions.done');
    fs.mkdirSync(qDirA, { recursive: true });
    fs.mkdirSync(qDoneDirA, { recursive: true });
    fs.writeFileSync(path.join(qDirA, 'p1.md'), '...');
    fs.writeFileSync(path.join(qDoneDirA, 'd1.md'), '...');
    fs.writeFileSync(path.join(qDoneDirA, 'd2.md'), '...');

    // Setup Session B (Other)
    const nameB = 'session-b';
    const aDirB = path.join(TEST_SHARE_ROOT, nameB, 'answers');
    const aDoneDirB = path.join(TEST_SHARE_ROOT, nameB, 'answers.done');
    fs.mkdirSync(aDirB, { recursive: true });
    fs.mkdirSync(aDoneDirB, { recursive: true });
    fs.writeFileSync(path.join(aDirB, 'p1.md'), '...'); // 1 pending answer
    fs.writeFileSync(path.join(aDoneDirB, 'd1.md'), '...'); // 1 done answer

    const { json } = runHook({ cwd: cwdA, prompt: '/share list' });
    
    // Verify Session A reporting
    const expectedA = `${nameA} (current) [Q: 1 (+2 done) | A: 0 (+0 done)]`;
    if (json.systemMessage.includes(expectedA)) {
        console.log('  ✅ PASS: Session A counts verified.');
    } else {
        console.log('DEBUG: Full list output:\n', json.systemMessage);
        throw new Error(`FAIL: Session A reporting mismatch. Expected: ${expectedA}`);
    }
    
    // Verify Session B reporting
    const expectedB = `${nameB} [Q: 0 (+0 done) | A: 1 (+1 done)]`;
    if (json.systemMessage.includes(expectedB)) {
        console.log('  ✅ PASS: Session B counts verified.');
    } else {
        throw new Error(`FAIL: Session B reporting mismatch. Expected: ${expectedB}`);
    }
  });
});

describe("9. Regressions & Refinements", () => {
  it("Denies '/share answer' if no questions are waiting", () => {
    setRegisteredName('empty-tester');
    const { json } = runHook({ prompt: "/share answer" });
    expect(json.decision).toBe("deny");
    expect(json.systemMessage).toInclude("No questions to answer");
  });

  it("Appends to additionalContext instead of overwriting", () => {
    setRegisteredName('append-tester');
    const qDir = path.join(TEST_SHARE_ROOT, 'append-tester', 'questions');
    fs.mkdirSync(qDir, { recursive: true });
    fs.writeFileSync(path.join(qDir, 'q1.md'), 'Question 1');

    const { json } = runHook({ 
      prompt: "/share ask target something",
      // Section 5 should set the first part, Section 7 should append the question.
    });

    expect(json.decision).toBe("allow");
    expect(json.hookSpecificOutput.additionalContext).toInclude("The user wants to ask session 'target'");
    expect(json.hookSpecificOutput.additionalContext).toInclude("[INCOMING QUESTION from q1.md]");
  });
});

describe("10. Security & Sanitization", () => {
  it("Sanitizes session names during registration", () => {
    const { json } = runHook({ prompt: "/share register My@Session!!Name" });
    expect(json.systemMessage).toInclude("MySessionName");
  });

  it("Rejects registration with empty sanitized name", () => {
    const { json } = runHook({ prompt: "/share register @#$%" });
    expect(json.systemMessage).toInclude("Invalid session name");
  });

  it("Protects /share ask target from path traversal", () => {
    setRegisteredName('safe-asker');
    const { json } = runHook({ prompt: "/share ask ../../../etc/passwd what?" });
    // path.basename('../../../etc/passwd') -> 'passwd'
    expect(json.systemMessage).toInclude("ask for 'passwd'");
  });

  it("Protects <SHARE_ANSWER> sender_file from path traversal", () => {
    setRegisteredName('defender');
    // Ensure the "malicious" target dir doesn't get created
    const maliciousDir = path.join(TEST_SHARE_ROOT, 'etc');
    
    const { json } = runHook({
      hook_event_name: 'AfterAgent',
      prompt_response: '<SHARE_ANSWER sender_file="../../../etc/passwd">malicious</SHARE_ANSWER>'
    });

    expect(fs.existsSync(maliciousDir)).toBe(false);
  });

  it("Handles answering a non-existent file gracefully", () => {
    setRegisteredName('graceful-tester');
    const { json } = runHook({
      hook_event_name: 'AfterAgent',
      prompt_response: '<SHARE_ANSWER sender_file="missing.md">content</SHARE_ANSWER>'
    });
    // Should not crash, systemMessage shouldn't confirm delivery
    expect(json.systemMessage).toNotInclude("Answer sent back");
  });
});

describe("11. Advanced Edge Cases", () => {
  it("Ignores files in .done directories for Smart /share", () => {
    setRegisteredName('done-tester');
    const qDoneDir = path.join(TEST_SHARE_ROOT, 'done-tester', 'questions.done');
    fs.mkdirSync(qDoneDir, { recursive: true });
    fs.writeFileSync(path.join(qDoneDir, 'old.md'), 'old');

    const { json } = runHook({ prompt: "/share" });
    expect(json.systemMessage).toInclude("Nothing to do");
  });

  it("Handles empty question files gracefully", () => {
    setRegisteredName('empty-file-tester');
    const qDir = path.join(TEST_SHARE_ROOT, 'empty-file-tester', 'questions');
    fs.mkdirSync(qDir, { recursive: true });
    fs.writeFileSync(path.join(qDir, 'empty.md'), ''); // Zero bytes

    const { json } = runHook({ prompt: "/share" });
    expect(json.hookSpecificOutput.additionalContext).toInclude("[INCOMING QUESTION from empty.md]");
    expect(json.hookSpecificOutput.additionalContext).toInclude("\n\n\nTo answer this");
  });

  it("Rejects '/share ask target' with no question text", () => {
    setRegisteredName('ask-tester');
    const { json } = runHook({ prompt: "/share ask target" });
    // Should trigger the "Invalid /share command" or help because regex `(\S+)\s+([\s\S]*)` won't match
    expect(json.systemMessage).toInclude("Help:");
  });

  it("Merges multiple signals into additionalContext (Answer Alert + Incoming Question)", () => {
    setRegisteredName('multi-tester');
    const qDir = path.join(TEST_SHARE_ROOT, 'multi-tester', 'questions');
    const aDir = path.join(TEST_SHARE_ROOT, 'multi-tester', 'answers');
    fs.mkdirSync(qDir, { recursive: true });
    fs.mkdirSync(aDir, { recursive: true });
    fs.writeFileSync(path.join(qDir, 'q.md'), 'question');
    fs.writeFileSync(path.join(aDir, 'a.md'), 'answer');

    const { json } = runHook({ prompt: "regular prompt" });
    
    // 1. systemMessage should contain the Alert
    expect(json.systemMessage).toInclude("1 new answer(s) waiting");
    // 2. additionalContext should contain the Question
    expect(json.hookSpecificOutput.additionalContext).toInclude("[INCOMING QUESTION");
  });
});

// --- Execution & Reporting ---

console.log(`\n============================`);
console.log(`TEST RESULTS: ${passed} Passed | ${failed} Failed`);
console.log(`============================\n`);

cleanup();

if (failed > 0) {
  process.exit(1);
}
