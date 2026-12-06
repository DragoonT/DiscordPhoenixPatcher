export type Bytes = Uint8Array<ArrayBuffer>;

export const utf8 = new TextEncoder();
export const text = new TextDecoder("utf-8", { ignoreBOM: true });

export function view(bytes: Bytes) {
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

export function* byteSequenceOffsets(bytes: Bytes, sequence: Bytes) {
    if (!sequence.length) {
        return;
    }
    for (let offset = bytes.indexOf(sequence[0]); offset >= 0; offset = bytes.indexOf(sequence[0], offset + 1)) {
        if (sequence.every((byte, index) => bytes[offset + index] === byte)) {
            yield offset;
        }
    }
}

export function concat(...parts: Bytes[]): Bytes {
    const result = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
    let offset = 0;
    for (const part of parts) {
        result.set(part, offset);
        offset += part.length;
    }
    return result;
}

export function uint32(value: number): Bytes {
    const data = new Uint8Array(4);
    view(data).setUint32(0, value, true);
    return data;
}

export function padded(bytes: Bytes): Bytes {
    return concat(bytes, new Uint8Array((4 - (bytes.length % 4)) % 4));
}

export function chunk(header: Bytes, ...parts: Bytes[]): Bytes {
    const bytes = concat(header, ...parts);
    view(bytes).setUint32(4, bytes.length, true);
    return bytes;
}

export function* chunks(bytes: Bytes): Generator<Bytes> {
    const data = view(bytes);
    let offset = data.getUint16(2, true);
    while (offset < bytes.length) {
        const size = data.getUint32(offset + 4, true);
        if (size < 8 || offset + size > bytes.length) {
            throw new Error("Invalid Android resource chunk.");
        }
        yield bytes.subarray(offset, offset + size);
        offset += size;
    }
}
