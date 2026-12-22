// Forgotten password: npm run reset-password -- <database>
// Needs the Postgres admin connection, so only someone in control of the server can run it.
import { createInterface } from 'node:readline/promises';
import { sealWithPassword, token } from './crypto.ts';
import { closeAll, control, initControl, setRolePassword } from './db.ts';

const name = process.argv[2];
await initControl();
const { rows } = await control.query('select login from tenant where name=$1', [name ?? '']);
if (!rows[0]) {
  console.error('Usage: npm run reset-password -- <database>   (no database with that name)');
} else {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const pass = await rl.question(`New password for "${rows[0].login}" on "${name}" (min 10 characters, shown as you type): `);
  rl.close();
  if (pass.length < 10) console.error('Too short, nothing changed.');
  else {
    const secret = token();
    await setRolePassword(name, secret);
    await control.query('update tenant set secret=$2 where name=$1', [name, await sealWithPassword(pass, secret)]);
    await control.query('delete from session where tenant=$1', [name]);
    console.log('Password changed. Restart PA if it is running, then sign in.');
  }
}
await closeAll();
