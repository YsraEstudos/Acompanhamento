import { decodeHttpText } from '../src/http';

function toBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

describe('UTF-8 decoding fast path', () => {
  it('returns valid UTF-8 payloads as decoded', () => {
    const bytes = new TextEncoder().encode('Ação SÃO');

    expect(decodeHttpText(toBuffer(bytes), 'text/html; charset=utf-8')).toBe('Ação SÃO');
  });

  it('still decodes a windows-1252 payload that is wrongly declared as UTF-8', () => {
    const bytes = new Uint8Array([0x41, 0xe7, 0xe3, 0x6f]);

    expect(decodeHttpText(toBuffer(bytes), 'text/html; charset=utf-8')).toBe('Ação');
  });
});
