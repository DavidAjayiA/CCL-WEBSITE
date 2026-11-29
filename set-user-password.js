/**
 * CCL Connect — Account Password Setter Tool
 * Sets or updates the password for any registered account in Firebase Auth.
 * Usage: node set-user-password.js <email> <newPassword>
 */

const path = 'C:/Users/DELL/AppData/Local/npm-cache/_npx/ba4f1959e38407b5/node_modules/firebase-tools/lib';
const { getGlobalDefaultAccount } = require(path + '/auth');
const { requireAuth } = require(path + '/requireAuth');
const { Client } = require(path + '/apiv2');
const { identityOrigin } = require(path + '/api');

async function main() {
  const targetEmail = process.argv[2];
  const newPassword = process.argv[3];

  if (!targetEmail || !newPassword) {
    console.error('Usage: node set-user-password.js <email> <newPassword>');
    process.exit(1);
  }

  if (newPassword.length < 8) {
    console.error('Password must be at least 8 characters long.');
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

  // Update password and ensure emailVerified is true
  const updateRes = await client.post('/v1/accounts:update', {
    targetProjectId: 'ccl-alumni-connect',
    localId: uid,
    password: newPassword,
    emailVerified: true
  });

  if (updateRes.status === 200) {
    console.log(`[SUCCESS] Password updated and email verified for: ${cleanEmail}`);
    console.log(`The user can now log in immediately with the new password.`);
  } else {
    console.error('Failed to update password:', updateRes.body);
  }
}

main().catch(err => {
  console.error('Error:', err.message || err);
  process.exit(1);
});
