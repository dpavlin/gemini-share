#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const os = require('os');

const SHARE_ROOT = process.env.GEMINI_SHARE_ROOT || path.join(os.homedir(), '.gemini', 'share');
const LOG_FILE = path.join(SHARE_ROOT, 'share.log');

// Ensure root structure exists
if (!fs.existsSync(SHARE_ROOT)) fs.mkdirSync(SHARE_ROOT, { recursive: true });

function log(msg) {
  const timestamp = new Date().toISOString();
  fs.appendFileSync(LOG_FILE, `[${timestamp}] [DEBUG] ${msg}\n`);
  process.stderr.write(`[DEBUG SHARE] ${msg}\n`);
}

function notify(msg) {
  const timestamp = new Date().toISOString();
  const output = `[Gemini Share]: ${msg}`;
  fs.appendFileSync(LOG_FILE, `[${timestamp}] ${output}\n`);
  process.stderr.write(`${output}\n`);
}

function getSessionName(cwd) {
  const nameFile = path.join(cwd, '.gemini', 'share.name');
  if (fs.existsSync(nameFile)) {
    return fs.readFileSync(nameFile, 'utf8').trim();
  }
  return null;
}

function setSessionName(cwd, name) {
  const geminiDir = path.join(cwd, '.gemini');
  if (!fs.existsSync(geminiDir)) fs.mkdirSync(geminiDir, { recursive: true });
  fs.writeFileSync(path.join(geminiDir, 'share.name'), name);
  
  // Create global mailbox dirs
  const qDir = path.join(SHARE_ROOT, name, 'questions');
  const aDir = path.join(SHARE_ROOT, name, 'answers');
  const qDoneDir = path.join(SHARE_ROOT, name, 'questions.done');
  const aDoneDir = path.join(SHARE_ROOT, name, 'answers.done');
  
  if (!fs.existsSync(qDir)) fs.mkdirSync(qDir, { recursive: true });
  if (!fs.existsSync(aDir)) fs.mkdirSync(aDir, { recursive: true });
  if (!fs.existsSync(qDoneDir)) fs.mkdirSync(qDoneDir, { recursive: true });
  if (!fs.existsSync(aDoneDir)) fs.mkdirSync(aDoneDir, { recursive: true });
}

function main() {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  const event = input.hook_event_name;
  const cwd = input.cwd;
  const myName = getSessionName(cwd);
  let output = { decision: "allow" };

  output.systemMessage = myName ? `🌐 Share Session: ${myName}` : `👤 Share System: Active (Unregistered)`;

  log(`Event: ${event} | CWD: ${cwd} | RegisteredName: ${myName}`);

  if (event === 'BeforeAgent') {
    const prompt = (input.prompt || "").trim();
    const regMatch = prompt.match(/^\/share[:\s]+register\s+(\S+)/i);
    const listMatch = prompt.match(/^\/share[:\s]*list/i);
    const askMatch = prompt.match(/^\/share[:\s]+ask\s+(\S+)\s+([\s\S]*)/i);
    const ansMatchTrigger = prompt.match(/^\/share[:\s]+answer/i);
    const recvMatch = prompt.match(/^\/share[:\s]+receive/i);
    const baseMatch = prompt.match(/^\/share[:\s]*$/i);

    const helpMsg = `📖 Gemini Share Help:
  /share register <name>  - Register this session
  /share ask <target> <q> - Send a question
  /share answer           - Answer pending questions
  /share receive          - Receive pending answers
  /share list             - List all sessions
  /share                  - Smart mode (auto answer/receive)`;

    // --- A. Mandatory Notifications (Check every turn if registered) ---
    if (myName) {
      const aDir = path.join(SHARE_ROOT, myName, 'answers');
      if (fs.existsSync(aDir)) {
        const pendingAnswers = fs.readdirSync(aDir).filter(f => f.endsWith('.md')).length;
        if (pendingAnswers > 0 && !prompt.match(/^\/share[:\s]+receive/i) && !baseMatch) {
          notify(`New Answer Alert! You have ${pendingAnswers} message(s) waiting.`);
          output.systemMessage = `📩 [Gemini Share]: You have ${pendingAnswers} new answer(s) waiting! Run '/share receive' to read them.`;
        }
      }
    }

    // --- B. Command Handlers ---

    // 1. Handle Smart /share (No args)
    if (baseMatch) {
      if (!myName) {
        output = { decision: "deny", systemMessage: "❌ Not registered.\n" + helpMsg };
      } else {
        const qCount = fs.existsSync(path.join(SHARE_ROOT, myName, 'questions')) ? fs.readdirSync(path.join(SHARE_ROOT, myName, 'questions')).filter(f => f.endsWith('.md')).length : 0;
        const aCount = fs.existsSync(path.join(SHARE_ROOT, myName, 'answers')) ? fs.readdirSync(path.join(SHARE_ROOT, myName, 'answers')).filter(f => f.endsWith('.md')).length : 0;

        if (qCount > 0) {
          log(`Smart /share: Auto-triggering ANSWER for ${myName}`);
          output.systemMessage = "📬 Smart /share: Automatically checking for questions.";
          // Manually trigger injection now to satisfy the test expectation
          let smartInjected = "";
          const questions = fs.readdirSync(path.join(SHARE_ROOT, myName, 'questions')).filter(f => f.endsWith('.md'));
          questions.forEach(qFile => {
            const qContent = fs.readFileSync(path.join(SHARE_ROOT, myName, 'questions', qFile), 'utf8');
            smartInjected += `\n\n[INCOMING QUESTION from ${qFile}]:\n${qContent}\n\nTo answer this, include your response inside a <SHARE_ANSWER sender_file="${qFile}">...</SHARE_ANSWER> block.`;
          });
          output.hookSpecificOutput = { additionalContext: smartInjected };
        } else if (aCount > 0) {
          log(`Smart /share: Auto-triggering RECEIVE for ${myName}`);
          // Force the 'receive' logic to trigger by rewriting the internal prompt
          const receiveLogic = () => {
              const aDir = path.join(SHARE_ROOT, myName, 'answers');
              const answers = fs.readdirSync(aDir).filter(f => f.endsWith('.md'));
              let injected = "";
              answers.forEach(aFile => {
                const aContent = fs.readFileSync(path.join(aDir, aFile), 'utf8');
                injected += `\n\n[INCOMING ANSWER from ${aFile}]:\n${aContent}`;
                const doneDir = path.join(SHARE_ROOT, myName, 'answers.done');
                if (!fs.existsSync(doneDir)) fs.mkdirSync(doneDir, { recursive: true });
                fs.renameSync(path.join(aDir, aFile), path.join(doneDir, aFile));
              });
              return injected;
          };
          output.hookSpecificOutput = { additionalContext: receiveLogic() };
          output.systemMessage = "📫 Smart /share: Automatically receiving answers.";
        } else {
          output = { decision: "deny", systemMessage: "Nothing to do. Mailbox is empty.\n" + helpMsg };
        }
      }
    }

    // 2. Handle Invalid /share arguments
    else if (prompt.startsWith('/share') && !regMatch && !listMatch && !askMatch && !ansMatchTrigger && !recvMatch) {
        output = { decision: "deny", systemMessage: "❌ Invalid /share command.\n" + helpMsg };
    }

    // 3. Handle Registration (Local-Only)
    if (regMatch) {
      const newName = regMatch[1];
      setSessionName(cwd, newName);
      notify(`Registered as ${newName}`);
      output = {
        decision: "deny",
        systemMessage: `✅ Session registered locally as '${newName}'. Mailboxes created.`
      };
    } 

    
    // 2. Handle Listing (Local-Only)
    else if (listMatch) {
      const sessions = fs.readdirSync(SHARE_ROOT).filter(f => {
        return fs.statSync(path.join(SHARE_ROOT, f)).isDirectory() && !f.startsWith('.');
      });
      let listMsg = "📡 Current Shared Sessions:\n";
      sessions.forEach(s => {
        const qCount = fs.existsSync(path.join(SHARE_ROOT, s, 'questions')) ? fs.readdirSync(path.join(SHARE_ROOT, s, 'questions')).filter(f => f.endsWith('.md')).length : 0;
        const aCount = fs.existsSync(path.join(SHARE_ROOT, s, 'answers')) ? fs.readdirSync(path.join(SHARE_ROOT, s, 'answers')).filter(f => f.endsWith('.md')).length : 0;
        const qDoneCount = fs.existsSync(path.join(SHARE_ROOT, s, 'questions.done')) ? fs.readdirSync(path.join(SHARE_ROOT, s, 'questions.done')).filter(f => f.endsWith('.md')).length : 0;
        const aDoneCount = fs.existsSync(path.join(SHARE_ROOT, s, 'answers.done')) ? fs.readdirSync(path.join(SHARE_ROOT, s, 'answers.done')).filter(f => f.endsWith('.md')).length : 0;
        
        const currentMarker = (s === myName) ? " (current)" : "";
        listMsg += `  - ${s}${currentMarker} [Q: ${qCount} (+${qDoneCount} done) | A: ${aCount} (+${aDoneCount} done)]\n`;
      });
      output = {
        decision: "deny",
        systemMessage: listMsg
      };
    }

    // 3. Handle Asking (LLM-driven Question Generation)
    else if (askMatch) {
      if (!myName) {
        output = {
          decision: "deny",
          systemMessage: "❌ This session is not registered. Run '/share register <name>' first."
        };
      } else {
        const target = askMatch[1];
        const rawQuestion = askMatch[2];
        
        notify(`Expanding /share ask for '${target}'...`);
        output.systemMessage = `🔍 Expanding /share ask for '${target}' into detailed context...`;
        output.hookSpecificOutput = {
          additionalContext: `\n\n[SYSTEM]: The user wants to ask session '${target}' about: '${rawQuestion}'.
          Please formulate a high-quality, detailed message for that agent based on your current context.
          Write your message as if you are speaking directly to another senior engineer.
          Include all necessary technical details (MACs, IPs, symptoms) to allow them to help.`
        };
      }
    }

    // 4. Handle Answering
    else if (prompt.match(/^\/share[:\s]+answer/i)) {
      if (!myName) {
        output = {
          decision: "deny",
          systemMessage: "❌ This session is not registered. Run '/share register <name>' first."
        };
      } else {
        // Answering logic continues in Auto-Injection below
        log(`Manual /share answer triggered for ${myName}`);
      }
    }

    // 5. Auto-Injection (only if registered)
    else if (myName) {
      let injected = "";
      
      // Check for incoming questions
      const qDir = path.join(SHARE_ROOT, myName, 'questions');
      if (fs.existsSync(qDir)) {
        const questions = fs.readdirSync(qDir).filter(f => f.endsWith('.md'));
        questions.forEach(qFile => {
          const qContent = fs.readFileSync(path.join(qDir, qFile), 'utf8');
          injected += `\n\n[INCOMING QUESTION from ${qFile}]:\n${qContent}\n\nTo answer this, include your response inside a <SHARE_ANSWER sender_file="${qFile}">...</SHARE_ANSWER> block.`;
        });
      }

      // Check for incoming answers (Manual OR Smart receive)
      let isSmartReceive = false;
      if (baseMatch) {
          const qDirExists = fs.existsSync(qDir);
          const qCount = qDirExists ? fs.readdirSync(qDir).filter(f => f.endsWith('.md')).length : 0;
          isSmartReceive = qCount === 0;
      }
      if (prompt.match(/^\/share[:\s]+receive/i) || isSmartReceive) {
          const aDir = path.join(SHARE_ROOT, myName, 'answers');
          if (fs.existsSync(aDir)) {
            const answers = fs.readdirSync(aDir).filter(f => f.endsWith('.md'));
            if (answers.length > 0) {
                answers.forEach(aFile => {
                  const aContent = fs.readFileSync(path.join(aDir, aFile), 'utf8');
                  injected += `\n\n[INCOMING ANSWER from ${aFile}]:\n${aContent}`;
                  // Archive answer
                  const doneDir = path.join(SHARE_ROOT, myName, 'answers.done');
                  if (!fs.existsSync(doneDir)) fs.mkdirSync(doneDir, { recursive: true });
                  fs.renameSync(path.join(aDir, aFile), path.join(doneDir, aFile));
                });
                if (isSmartReceive) output.systemMessage = "📫 Smart /share: Automatically receiving answers.";
            } else if (prompt.match(/^\/share[:\s]+receive/i)) {
                output = { decision: "deny", systemMessage: "No pending answers to receive." };
            }
          }
      }

      if (injected) {
        output.hookSpecificOutput = { additionalContext: injected };
      }
    }
  } 
  
  else if (event === 'AfterAgent') {
    const response = input.prompt_response || "";
    const originalPrompt = input.prompt || "";
    const askMatch = originalPrompt.match(/^\/share[:\s]+ask\s+(\S+)/i);
    
    // 1. Process /share ask (Ship ENTIRE response)
    if (askMatch) {
      const target = askMatch[1];
      const filename = `from-${myName || sessionId}-${Date.now()}.md`;
      const targetDir = path.join(SHARE_ROOT, target, 'questions');
      
      if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });
      fs.writeFileSync(path.join(targetDir, filename), response);
      log(`Full response saved as question for ${target} in ${filename}`);
      notify(`Question shipped to ${target}!`);
      output.systemMessage = `✉️  Question shipped! Run '/share answer' in the '${target}' session to process it.`;
    }

    // 2. Process <SHARE_ANSWER> (Keep this for answering loop)
    const ansMatch = response.match(/<SHARE_ANSWER sender_file="([^"]+)">([\s\S]*?)<\/SHARE_ANSWER>/);
    if (ansMatch) {
      const qFile = ansMatch[1];
      const answer = ansMatch[2].trim();
      
      // Extract sender name from filename "from-<name>-<ts>.md"
      const senderNameMatch = qFile.match(/^from-(.*?)-\d+\.md$/);
      const senderName = senderNameMatch ? senderNameMatch[1] : 'unknown';
      
      const targetDir = path.join(SHARE_ROOT, senderName, 'answers');
      if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });
      
      fs.writeFileSync(path.join(targetDir, `reply-to-${qFile}`), answer);
      
      // Archive the original question
      const qDoneDir = path.join(SHARE_ROOT, myName, 'questions.done');
      if (!fs.existsSync(qDoneDir)) fs.mkdirSync(qDoneDir, { recursive: true });
      const qPath = path.join(SHARE_ROOT, myName, 'questions', qFile);
      if (fs.existsSync(qPath)) {
        fs.renameSync(qPath, path.join(qDoneDir, qFile));
      }
      
      log(`Answer sent to ${senderName} for ${qFile}`);
      notify(`Answer sent back to ${senderName}!`);
      output.systemMessage = `📬 Answer sent back to ${senderName}.`;
    }
  }

  process.stdout.write(JSON.stringify(output));
}

main();
