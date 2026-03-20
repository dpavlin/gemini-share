#!/bin/bash
# Gemini Share Integration Tests
# This script verifies the file-system side effects of the /share extension.

set -e

SHARE_DIR="$HOME/.gemini/share"
TEST_SESSION="test-asker"
TARGET_SESSION="test-target"

echo "--- 1. Testing /share:register ---"
# We'll run the command and check if the directories are created.
gemini --prompt "/share:register $TEST_SESSION"

if [ -d "$SHARE_DIR/$TEST_SESSION/questions" ] && [ -d "$SHARE_DIR/$TEST_SESSION/answers" ]; then
    echo "PASS: Directories for $TEST_SESSION created."
else
    echo "FAIL: Directories for $TEST_SESSION not found."
    exit 1
fi

echo "--- 2. Testing /share:ask ---"
# We first register the target as well so it's ready.
gemini --prompt "/share:register $TARGET_SESSION"
gemini --prompt "/share:ask $TARGET_SESSION hello from test suite"

# Check if a markdown file exists in target's questions directory.
FILE_COUNT=$(ls -1 "$SHARE_DIR/$TARGET_SESSION/questions" | wc -l)
if [ "$FILE_COUNT" -gt 0 ]; then
    echo "PASS: Question file found in $TARGET_SESSION mailbox."
else
    echo "FAIL: No question file found in $TARGET_SESSION mailbox."
    exit 1
fi

echo "--- 3. Testing /share:list ---"
# Just ensure the list command runs without error and shows our sessions.
gemini --prompt "/share:list" | grep -q "$TEST_SESSION" && echo "PASS: /share:list shows registered sessions."

echo "--- 4. Testing /share:answer ---"
# Run answer in the target session context.
# Note: The agent needs context that its name is TARGET_SESSION.
# Since we're running one-off prompts, we'll prepend the registration context.
gemini --prompt "I am $TARGET_SESSION. /share:answer"

# Check if an answer file appeared in the asker's directory.
ANSWER_COUNT=$(ls -1 "$SHARE_DIR/$TEST_SESSION/answers" | wc -l)
if [ "$ANSWER_COUNT" -gt 0 ]; then
    echo "PASS: Answer file found in $TEST_SESSION mailbox."
else
    echo "FAIL: No answer file found in $TEST_SESSION mailbox."
    exit 1
fi

# Cleanup
rm -rf "$SHARE_DIR/$TEST_SESSION"
rm -rf "$SHARE_DIR/$TARGET_SESSION"

echo "--- ALL TESTS PASSED ---"
