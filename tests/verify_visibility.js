const { spawn } = require('child_process');

async function testInteractive() {
  console.log('--- Starting Patched Gemini CLI ---');
  const gemini = spawn('node', ['/home/dpavlin/gemini-cli/bundle/gemini.js'], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, TERM: 'xterm-256color' }
  });

  let output = '';
  gemini.stdout.on('data', (data) => {
    output += data.toString();
    // process.stdout.write(data); // Echo for visibility
  });

  gemini.stderr.on('data', (data) => {
    // process.stderr.write(data);
  });

  // Give it time to load
  await new Promise(r => setTimeout(r, 5000));

  console.log('--- Sending /share ask command ---');
  gemini.stdin.write('/share ask target hello\n');

  // Wait for LLM to think and respond
  await new Promise(r => setTimeout(r, 10000));

  gemini.kill();

  console.log('\n--- Final Output Check ---');
  if (output.includes('Expanding')) {
    console.log('✅ SUCCESS: "Expanding" notification found in interactive output.');
  } else {
    console.log('❌ FAIL: "Expanding" notification NOT found.');
    console.log('Full Output log (first 1000 chars):', output.substring(0, 1000));
  }
}

testInteractive();
