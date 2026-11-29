/**
 * CCL Connect — Account Email Verifier Tool
 * Instantly marks any registered account's email as verified in Firebase Auth.
 * Usage: node verify-account.js <email>
 */

const path = 'C:/Users/DELL/AppData/Local/npm-cache/_npx/ba4f1959e38407b5/node_modules/firebase-tools/lib';
const { getGlobalDefaultAccount } = require(path + '/auth');
const { requireAuth } = require(path + '/requireAuth');
const { Client } = require(path + '/apiv2');
const { identityOrigin, googleOrigin } = require(path + '/api');

async function main() {
  const targetEmail = process.argv[2];
  if (!targetEmail) {
    console.error('Usage: node verify-account.js <email>');
    process.exit(1);
  }

  const cleanEmail = targetEmail.trim().toLowerCase();
  console.log(`Looking up user: ${cleanEmail}...`);

  const account = getGlobalDefaultAccount();
  if (!account) {
    console.error('No Firebase credentials found. Please run: firebase login');
    process.exit(1);
  }

  const options = { project: 'ccl-alumni-connect', user: account.user, tokens: account.tokens };
  await requireAuth(options);

  const client = new Client({ urlPrefix: identityOrigin(), auth: true });

  // Find user by email
  const queryRes = await client.post('/v1/projects/ccl-alumni-connect/accounts:query', {
    expression: [{ email: cleanEmail }],
    limit: '1'
  });

  const users = queryRes.body.userInfo;
  if (!users || !users.length) {
    console.error(`No account found in Firebase Auth for: ${cleanEmail}`);
    process.exit(1);
  }

  const user = users[0];
  const uid = user.localId;
  console.log(`Found account: ${user.displayName || 'Member'} (UID: ${uid})`);
  console.log(`Current emailVerified status: ${user.emailVerified}`);

  if (user.emailVerified) {
    console.log(`[SUCCESS] Account ${cleanEmail} is ALREADY verified!`);
    return;
  }

  // Update emailVerified to true
  const updateRes = await client.post('/v1/accounts:update', {
    targetProjectId: 'ccl-alumni-connect',
    localId: uid,
    emailVerified: true
  });

  if (updateRes.status === 200) {
    console.log(`[SUCCESS] Email verification complete for: ${cleanEmail}`);
    console.log(`The user can now log in immediately on login.html.`);
  } else {
    console.error('Failed to update emailVerified:', updateRes.body);
  }
}

main().catch(err => {
  console.error('Error:', err.message || err);
  process.exit(1);
});
