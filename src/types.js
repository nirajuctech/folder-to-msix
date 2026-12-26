'use strict';
/*
 * Content types by file extension, and which files are stored as they are because they are compressed already.
 * Taken from the table in Microsoft's MSIX SDK (see NOTICE), shortened to what apps usually contain, plus woff,
 * woff2 and webp, which that table does not know.
 */
const TYPES = {
  appx: 'application/vnd.ms-appx', cab: 'application/vnd.ms-cab-compressed', css: 'text/css', csv: 'text/csv',
  dll: 'application/x-msdownload', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  exe: 'application/x-msdownload', gif: 'image/gif', gz: 'application/x-gzip-compressed', htm: 'text/html', html: 'text/html',
  ico: 'image/vnd.microsoft.icon', jpeg: 'image/jpeg', jpg: 'image/jpeg', js: 'application/x-javascript', json: 'application/json',
  m4a: 'audio/mp4', mov: 'video/quicktime', mp3: 'audio/mpeg', mpeg: 'video/mpeg', mpg: 'video/mpeg', pdf: 'application/pdf',
  png: 'image/png', rar: 'application/x-rar-compressed', rtf: 'text/richtext', svg: 'image/svg+xml', tif: 'image/tiff',
  tiff: 'image/tiff', txt: 'text/plain', wav: 'audio/wav', xaml: 'application/xaml+xml', xhtml: 'application/xhtml+xml',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xml: 'text/xml', xsd: 'text/xml',
  zip: 'application/x-zip-compressed',
};
const STORED = new Set(['appx', 'cab', 'docx', 'gif', 'gz', 'jpeg', 'jpg', 'm4a', 'mov', 'mp3', 'mpeg', 'mpg', 'png', 'rar', 'webp', 'woff', 'woff2', 'xlsx', 'zip']);

const extensionOf = (name) => {
  const last = name.slice(name.lastIndexOf('/') + 1);
  return last.includes('.') ? last.slice(last.lastIndexOf('.') + 1).toLowerCase() : '';
};

module.exports = {
  extensionOf,
  typeOf: (name) => TYPES[extensionOf(name)] || 'application/octet-stream',
  isStored: (name) => STORED.has(extensionOf(name)),
};
