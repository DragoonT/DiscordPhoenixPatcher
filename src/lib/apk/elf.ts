import { type Bytes, view } from "./binary.ts";

export function readElfCode(bytes: Bytes) {
    const data = view(bytes);
    const is64Bit = bytes[4] === 2;
    const headerSize = is64Bit ? 64 : 52;
    if (
        data.byteLength < headerSize ||
        data.getUint32(0) !== 0x7f454c46 ||
        (bytes[4] !== 1 && !is64Bit) ||
        bytes[5] !== 1 ||
        bytes[6] !== 1 ||
        data.getUint16(16, true) !== 3
    ) {
        throw new Error("Expected a little-endian ELF shared library.");
    }

    function fileWord(offset: number) {
        const value = is64Bit ? Number(data.getBigUint64(offset, true)) : data.getUint32(offset, true);
        if (!Number.isSafeInteger(value)) {
            throw new Error("ELF value exceeds the supported integer range.");
        }
        return value;
    }

    function* headers(table: number, stride: number, count: number, minimumSize: number) {
        if (table < headerSize || stride < minimumSize || table + stride * count > bytes.length) {
            throw new Error("Invalid ELF header table.");
        }
        for (let index = 0; index < count; index++) {
            yield table + index * stride;
        }
    }

    const segments: { offset: number; address: number; size: number }[] = [];
    const programTable = fileWord(is64Bit ? 32 : 28);
    const programStride = data.getUint16(is64Bit ? 54 : 42, true);
    const programCount = data.getUint16(is64Bit ? 56 : 44, true);
    for (const segment of headers(programTable, programStride, programCount, is64Bit ? 56 : 32)) {
        const type = data.getUint32(segment, true);
        const flags = data.getUint32(segment + (is64Bit ? 4 : 24), true);
        if (type !== 1 || (flags & 1) === 0) {
            continue;
        }
        const offset = fileWord(segment + (is64Bit ? 8 : 4));
        const address = fileWord(segment + (is64Bit ? 16 : 8));
        const size = fileWord(segment + (is64Bit ? 32 : 16));
        const memorySize = fileWord(segment + (is64Bit ? 40 : 20));
        if (size > memorySize || offset + size > bytes.length) {
            throw new Error("Invalid executable ELF segment.");
        }
        if (size) {
            segments.push({ offset, address, size });
        }
    }

    const code: DataView[] = [];
    const sectionTable = fileWord(is64Bit ? 40 : 32);
    const sectionCount = data.getUint16(is64Bit ? 60 : 48, true);
    if (sectionTable || sectionCount) {
        const stride = data.getUint16(is64Bit ? 58 : 46, true);
        for (const section of headers(sectionTable, stride, sectionCount, is64Bit ? 64 : 40)) {
            const type = data.getUint32(section + 4, true);
            const flags = data.getUint32(section + 8, true);
            // SHT_PROGBITS with both SHF_ALLOC and SHF_EXECINSTR.
            if (type !== 1 || (flags & 6) !== 6) {
                continue;
            }
            const address = fileWord(section + (is64Bit ? 16 : 12));
            const offset = fileWord(section + (is64Bit ? 24 : 16));
            const size = fileWord(section + (is64Bit ? 32 : 20));
            if (!size) {
                continue;
            }
            const mapped = segments.some(segment => {
                const delta = offset - segment.offset;
                return delta >= 0 && delta <= segment.size - size && delta === address - segment.address;
            });
            if (!mapped) {
                throw new Error("Executable ELF section is outside its load mapping.");
            }
            code.push(view(bytes.subarray(offset, offset + size)));
        }
    } else {
        for (const { offset, size } of segments) {
            code.push(view(bytes.subarray(offset, offset + size)));
        }
    }
    if (!code.length) {
        throw new Error("ELF file contains no executable code.");
    }
    return { machine: data.getUint16(18, true), is64Bit, code };
}
