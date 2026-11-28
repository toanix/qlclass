// Workers-compatible tối giản cho body-parser (chỉ cần UTF-8).
export function decode(buf) {
  return Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf ?? '');
}

export function encode(value) {
  return Buffer.from(String(value ?? ''), 'utf8');
}

export function encodingExists(encoding) {
  if (!encoding) return true;
  return /^(utf-?8|utf8|ascii|us-ascii|latin1|latin-1)$/i.test(String(encoding));
}

export function getDecoder() {
  return {
    write(chunk) {
      return decode(chunk);
    },
    end() {
      return '';
    }
  };
}

export default { decode, encode, encodingExists, getDecoder };
