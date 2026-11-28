// Makes the key pair for browser push (VAPID). Run once:  node scripts/make-vapid-keys.mjs
// Put the public key in wrangler.jsonc under "vars" as VAPID_PUBLIC_KEY, and store the private key as a secret:
//   npx wrangler secret put VAPID_PRIVATE_KEY
// Keep the private key out of the repository. Changing the pair later makes every browser subscribe again.
const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const b64u = (b) => Buffer.from(b).toString('base64url');
const pub = b64u(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey)));
const priv = (await crypto.subtle.exportKey('jwk', kp.privateKey)).d;
console.log('VAPID_PUBLIC_KEY  (a variable, safe to commit):\n' + pub + '\n');
console.log('VAPID_PRIVATE_KEY (a secret, never commit):\n' + priv + '\n');
