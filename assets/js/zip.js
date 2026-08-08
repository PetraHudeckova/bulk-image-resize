/*
 * zip.js — minimal, dependency-free ZIP writer (store method, no deflate).
 *
 * JPEG/PNG/WebP payloads are already entropy-coded, so deflating them costs CPU
 * and saves ~0%. Storing them lets us emit a spec-compliant archive with a few
 * dozen lines of byte writing instead of pulling in a compression library.
 *
 * Zip64 is not implemented: archives and individual entries must stay under 4 GB.
 */
(function (global) {
  'use strict';

  var CRC_TABLE = (function () {
    var table = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    var crc = 0xffffffff;
    for (var i = 0; i < bytes.length; i++) {
      crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  /* MS-DOS date/time, as used by the ZIP central directory. */
  function dosDateTime(date) {
    var year = date.getFullYear();
    if (year < 1980) { year = 1980; }
    return {
      time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
      date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()
    };
  }

  function Writer(size) {
    this.view = new DataView(new ArrayBuffer(size));
    this.bytes = new Uint8Array(this.view.buffer);
    this.offset = 0;
  }
  Writer.prototype.u16 = function (value) {
    this.view.setUint16(this.offset, value, true);
    this.offset += 2;
  };
  Writer.prototype.u32 = function (value) {
    this.view.setUint32(this.offset, value >>> 0, true);
    this.offset += 4;
  };
  Writer.prototype.raw = function (bytes) {
    this.bytes.set(bytes, this.offset);
    this.offset += bytes.length;
  };

  var utf8 = new TextEncoder();

  /**
   * Build a ZIP archive.
   * @param {Array<{name: string, data: Uint8Array, date?: Date}>} entries
   * @returns {Blob}
   */
  function createZip(entries) {
    var prepared = entries.map(function (entry) {
      var nameBytes = utf8.encode(entry.name);
      var stamp = dosDateTime(entry.date || new Date());
      return {
        nameBytes: nameBytes,
        data: entry.data,
        crc: crc32(entry.data),
        time: stamp.time,
        date: stamp.date,
        offset: 0
      };
    });

    var localSize = prepared.reduce(function (sum, e) {
      return sum + 30 + e.nameBytes.length + e.data.length;
    }, 0);
    var centralSize = prepared.reduce(function (sum, e) {
      return sum + 46 + e.nameBytes.length;
    }, 0);

    var out = new Writer(localSize + centralSize + 22);

    // Local file headers + data
    prepared.forEach(function (e) {
      e.offset = out.offset;
      out.u32(0x04034b50);        // signature
      out.u16(20);                // version needed
      out.u16(0x0800);            // flags: UTF-8 filenames
      out.u16(0);                 // method: store
      out.u16(e.time);
      out.u16(e.date);
      out.u32(e.crc);
      out.u32(e.data.length);     // compressed size
      out.u32(e.data.length);     // uncompressed size
      out.u16(e.nameBytes.length);
      out.u16(0);                 // extra field length
      out.raw(e.nameBytes);
      out.raw(e.data);
    });

    // Central directory
    var centralStart = out.offset;
    prepared.forEach(function (e) {
      out.u32(0x02014b50);        // signature
      out.u16(0x031e);            // version made by (UNIX, 3.0)
      out.u16(20);                // version needed
      out.u16(0x0800);            // flags: UTF-8 filenames
      out.u16(0);                 // method: store
      out.u16(e.time);
      out.u16(e.date);
      out.u32(e.crc);
      out.u32(e.data.length);
      out.u32(e.data.length);
      out.u16(e.nameBytes.length);
      out.u16(0);                 // extra field length
      out.u16(0);                 // comment length
      out.u16(0);                 // disk number start
      out.u16(0);                 // internal attributes
      out.u32(0o100644 << 16);    // external attributes: regular file, 0644
      out.u32(e.offset);
      out.raw(e.nameBytes);
    });

    // End of central directory
    var centralEnd = out.offset;
    out.u32(0x06054b50);
    out.u16(0);                                 // this disk
    out.u16(0);                                 // disk with central dir
    out.u16(prepared.length);
    out.u16(prepared.length);
    out.u32(centralEnd - centralStart);
    out.u32(centralStart);
    out.u16(0);                                 // comment length

    return new Blob([out.bytes], { type: 'application/zip' });
  }

  global.BIRZip = { createZip: createZip, crc32: crc32 };
})(window);
