# Gemini Share Extension

Minimalist, file-based cross-session communication for the Gemini CLI. This extension allows one agent session to ask questions to another, maintaining context and reasoning across independent terminal tabs.

## Features

- **Sticky Registration:** Persistent session naming tied to your project directory via `.gemini/share.name`.
- **Hybrid Hook Architecture:** Uses local Node.js logic for file plumbing and the LLM for intelligent question generation.
- **Prompt Expansion:** Automatically expands short `/share ask` commands into detailed, context-aware technical queries.
- **Smart Mode:** The `/share` command automatically detects if you have pending questions to answer or responses to receive.
- **Local-Only Commands:** `/share list` and `/share register` execute entirely on your machine (zero tokens used).
- **Archival History:** Processed messages are archived in `questions.done/` and `answers.done/` for a full interaction audit trail.

## Installation

1. Clone or move this repository to your preferred development folder.
2. Link the extension to your Gemini CLI:
   ```bash
   gemini extensions link /home/dpavlin/gemini-share
   ```
3. Reload extensions in any active session:
   ```bash
   /extensions reload
   ```

## Usage

| Command | Description |
| :--- | :--- |
| `/share register <name>` | Register the current directory/session with a friendly name. |
| `/share ask <target> <q>` | Formulate and send a context-aware question to another session. |
| `/share answer` | Process and reply to any questions waiting in your mailbox. |
| `/share receive` | Pull responses from other sessions into your current context. |
| `/share list` | Show all registered sessions and their message counts (pending/done). |
| `/share` | **Smart Mode:** Auto-triggers `answer` or `receive` based on mailbox state. |

## Directory Structure

Mailboxes are stored in `~/.gemini/share/`:
```text
~/.gemini/share/<name>/
  ├── questions/       # Unprocessed incoming questions
  ├── questions.done/  # History of questions you answered
  ├── answers/         # Incoming responses for you
  └── answers.done/    # History of responses you read
```

## Development & Testing

This extension includes a robust regression test suite that uses isolated temporary directories.

**Run tests:**
```bash
npm test
```

**Debug logs:**
Hook activity is logged to `stderr` with the `[DEBUG SHARE]` prefix and colorized `󰙒` status icons.
