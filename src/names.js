'use strict';
/*
 * Which file names a package may hold, and how they are written inside it.
 * The rules and the list of encoded characters follow Microsoft's MSIX SDK (see NOTICE).
 */

// These characters are written as %XX, and so is everything outside ASCII. encodeURIComponent leaves some of them
// alone (! ' ( )), but Windows looks a file up under the fully encoded name.
const ENCODED = new Set(' !#$%&\'()+,;=@[]^`{}');

function encodeName(name) {
  let out = '';
  for (const byte of Buffer.from(name, 'utf8')) {
    const c = String.fromCharCode(byte);
    out += byte > 0x7e || ENCODED.has(c) ? '%' + byte.toString(16).toUpperCase().padStart(2, '0') : c;
  }
  return out;
}

const DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;
// Files that every package has or may get, and which therefore cannot come from the app.
const RESERVED = new Set(['appxmanifest.xml', 'appxblockmap.xml', 'appxsignature.p7x', '[content_types].xml']);
const RESERVED_STARTS = ['appxmetadata', 'microsoft.system.package.metadata'];

// Says what is wrong with a name (parts separated by /), or returns ''.
function nameProblem(name) {
  if (RESERVED.has(name.toLowerCase())) return 'this name belongs to the package itself';
  const parts = name.split('/');
  if (RESERVED_STARTS.some((r) => name.toLowerCase().startsWith(r))) return 'names that start like this belong to Windows';
  if (!name.isWellFormed() || /[\ufffe\uffff]/.test(name)) return 'the name is not valid Unicode';
  if (/(^|\/)_rels\/.*\.rels$/i.test(name)) return 'the package format keeps .rels files in _rels folders for itself';
  for (const part of parts) {
    if (!part || part === '.' || part === '..') return 'the path is not a plain relative path';
    if (/[\u0000-\u001f"*:<>?\\|]/.test(part)) return 'Windows does not allow one of its characters ( " * : < > ? \\ | )';
    if (/[. ]$/.test(part)) return 'Windows does not allow a name that ends in a dot or a space';
    if (part.length > 255) return 'one part of the name is longer than 255 characters';
    if (DEVICE.test(part)) return 'Windows keeps this name for a device';
    if (/^xn--/i.test(part)) return 'a name in a package may not start with xn--';
  }
  return '';
}

module.exports = { encodeName, nameProblem };
