/**
 * Minimal node-forge entry (AES + SHA-256 only). Deep imports avoid `index.js`, which pulls
 * modules that `require('crypto')` and break the Metro bundle.
 */
type Forge = typeof import('node-forge');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const forge: Forge = require('node-forge/lib/forge');
// eslint-disable-next-line @typescript-eslint/no-require-imports
require('node-forge/lib/aes');
// eslint-disable-next-line @typescript-eslint/no-require-imports
require('node-forge/lib/sha256');
export default forge;
