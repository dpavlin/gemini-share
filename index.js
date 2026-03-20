#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const os = require('os');

const SHARE_ROOT = path.join(os.homedir(), '.gemini', 'share');
const SESSIONS_FILE = path.join(SHARE_ROOT, '.sessions.json');

// Ensure root structure exists
if (!fs.existsSync(SHARE_ROOT)) fs.mkdirSync(SHARE_ROOT, { recursive: true });

function log(msg) {
  process.stderr.write(`[DEBUG SHARE] ${msg}\n`);
}

function getSessionName(sessionId) {
  if (!fs.existsSync(SESSIONS_FILE)) return null;
  const sessions = JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf8'));
  return sessions[sessionId] || null;
}

function setSessionName(sessionId, name) {
  let sessions = {};
  if (fs.existsSync(SESSIONS_FILE)) {
    sessions = JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf8'));
  }
  sessions[sessionId] = name;
  fs.writeFileSync(SESSIONS_FILE, JSON.stringify(sessions, null, 2));
  
  // Create mailbox dirs
  const qDir = path.join(SHARE_ROOT, name, 'questions');
  const aDir = path.join(SHARE_ROOT, name, 'answers');
  if (!fs.existsSync(qDir)) fs.mkdirSync(qDir, { recursive: true });
  if (!fs.existsSync(aDir)) fs.mkdirSync(aDir, { recursive: true });
}

function main() {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  const event = input.hook_event_name;
  const sessionId = input.session_id;
  const myName = getSessionName(sessionId);
  let output = { decision: "allow" };

  log(`Event: ${event} | SessionID: ${sessionId} | RegisteredName: ${myName}`);

  if (event === 'BeforeAgent') {
    const prompt = input.prompt;

    // 1. Handle Registration (Local-Only)
    if (prompt.startsWith('/share register ') || prompt.startsWith('/share:register ')) {
      const newName = prompt.split(' ')[2];
      setSessionName(sessionId, newName);
      output = {
        decision: "deny",
        systemMessage: `✅ Session registered locally as '${newName}'. Mailboxes created.`
      };
    } 
    
    // 2. Handle Listing (Local-Only)
    else if (prompt.startsWith('/share list') || prompt.startsWith('/share:list')) {
      const sessions = fs.readdirSync(SHARE_ROOT).filter(f => !f.startsWith('.'));
      let listMsg = "📡 Current Shared Sessions:\n";
      sessions.forEach(s => {
        const qCount = fs.existsSync(path.join(SHARE_ROOT, s, 'questions')) ? fs.readdirSync(path.join(SHARE_ROOT, s, 'questions')).length : 0;
        const aCount = fs.existsSync(path.join(SHARE_ROOT, s, 'answers')) ? fs.readdirSync(path.join(SHARE_ROOT, s, 'answers')).length : 0;
        const currentMarker = (s === myName) ? " (current)" : "";
        listMsg += `  - ${s}${currentMarker} [Questions: ${qCount} | Answers: ${aCount}]\n`;
      });
      output = {
        decision: "deny",
        systemMessage: listMsg
      };
    }

    // 3. Handle Asking (LLM-driven Question Generation)
    else if (prompt.startsWith('/share ask ') || prompt.startsWith('/share:ask ')) {
      const parts = prompt.split(' ');
      const target = parts[2];
      const rawQuestion = parts.slice(3).join(' ');
      
      output.systemMessage = `🔍 Expanding /share ask for ${target}...`;
      output.hookSpecificOutput = {
        additionalContext: `\n\n[SYSTEM]: The user wants to ask '${target}' about '${rawQuestion}'. 
        Please use your current context to formulate a high-quality, detailed question for the other agent.
        IMPORTANT: Your output MUST contain the final question inside a <SHARE_ASK target="${target}">...</SHARE_ASK> block.`
      };
    }

    // 4. Handle Answering & Auto-Injection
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

      // Check for incoming answers
      if (prompt.startsWith('/share receive')) {
          const aDir = path.join(SHARE_ROOT, myName, 'answers');
          if (fs.existsSync(aDir)) {
            const answers = fs.readdirSync(aDir).filter(f => f.endsWith('.md'));
            answers.forEach(aFile => {
              const aContent = fs.readFileSync(path.join(aDir, aFile), 'utf8');
              injected += `\n\n[INCOMING ANSWER from ${aFile}]:\n${aContent}`;
              fs.unlinkSync(path.join(aDir, aFile)); // Cleanup answer after reading
            });
          }
      }

      if (injected) {
        output.hookSpecificOutput = { additionalContext: injected };
      }
    }
  } 
  
  else if (event === 'AfterAgent') {
    const response = input.prompt_response;
    
    // 1. Process <SHARE_ASK>
    const askMatch = response.match(/<SHARE_ASK target="([^"]+)">([\s\S]*?)<\/SHARE_ASK>/);
    if (askMatch) {
      const target = askMatch[1];
      const question = askMatch[2].trim();
      const filename = `from-${myName || sessionId}-${Date.now()}.md`;
      const targetDir = path.join(SHARE_ROOT, target, 'questions');
      
      if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });
      fs.writeFileSync(path.join(targetDir, filename), question);
      log(`Question saved for ${target} in ${filename}`);
      output.systemMessage = `✉️  Question delivered to ${target}'s mailbox.`;
    }

    // 2. Process <SHARE_ANSWER>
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
      
      // Cleanup the original question
      const myQPath = path.join(SHARE_ROOT, myName, 'questions', qFile);
      if (fs.existsSync(myQPath)) fs.unlinkSync(myQPath);
      
      log(`Answer sent to ${senderName} for ${qFile}`);
      output.systemMessage = `📬 Answer sent back to ${senderName}.`;
    }
  }

  process.stdout.write(JSON.stringify(output));
}

main();
