import { type Bytes, text, view } from "./binary.ts";

type LoadSegment = {
    offset: number;
    address: number;
    size: number;
    executable: boolean;
};

type Section = {
    name: string;
    type: number;
    flags: number;
    address: number;
    offset: number;
    size: number;
};

export function readElf(bytes: Bytes) {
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

    const loads: LoadSegment[] = [];
    const programTable = fileWord(is64Bit ? 32 : 28);
    const programStride = data.getUint16(is64Bit ? 54 : 42, true);
    const programCount = data.getUint16(is64Bit ? 56 : 44, true);
    for (const header of headers(programTable, programStride, programCount, is64Bit ? 56 : 32)) {
        if (data.getUint32(header, true) !== 1) {
            continue;
        }
        const flags = data.getUint32(header + (is64Bit ? 4 : 24), true);
        const offset = fileWord(header + (is64Bit ? 8 : 4));
        const address = fileWord(header + (is64Bit ? 16 : 8));
        const size = fileWord(header + (is64Bit ? 32 : 16));
        const memorySize = fileWord(header + (is64Bit ? 40 : 20));
        if (size > memorySize || offset + size > bytes.length || !Number.isSafeInteger(address + memorySize)) {
            throw new Error("Invalid ELF load segment.");
        }
        if (size) {
            loads.push({ offset, address, size, executable: (flags & 1) !== 0 });
        }
    }

    const sectionTable = fileWord(is64Bit ? 40 : 32);
    const sectionStride = data.getUint16(is64Bit ? 58 : 46, true);
    const sectionCount = data.getUint16(is64Bit ? 60 : 48, true);
    const namesIndex = data.getUint16(is64Bit ? 62 : 50, true);
    if (!sectionTable || !namesIndex || namesIndex >= sectionCount) {
        throw new Error("Phoenix host patching requires named ELF sections.");
    }

    function readSection(header: number) {
        return {
            type: data.getUint32(header + 4, true),
            flags: data.getUint32(header + 8, true),
            address: fileWord(header + (is64Bit ? 16 : 12)),
            offset: fileWord(header + (is64Bit ? 24 : 16)),
            size: fileWord(header + (is64Bit ? 32 : 20))
        };
    }

    const sectionHeaders = [...headers(sectionTable, sectionStride, sectionCount, is64Bit ? 64 : 40)];
    const namesSection = readSection(sectionHeaders[namesIndex]);
    if (namesSection.type !== 3 || namesSection.offset + namesSection.size > bytes.length) {
        throw new Error("Invalid ELF section names.");
    }
    const names = bytes.subarray(namesSection.offset, namesSection.offset + namesSection.size);
    const sections = sectionHeaders.map(header => {
        const start = data.getUint32(header, true);
        const end = names.indexOf(0, start);
        if (end < 0) {
            throw new Error("Invalid ELF section name.");
        }
        return { name: text.decode(names.subarray(start, end)), ...readSection(header) };
    });

    function mappedSection(section: Section, executable = false) {
        const mapped = loads.some(load => {
            const delta = section.offset - load.offset;
            return (
                (!executable || load.executable) &&
                delta >= 0 &&
                delta <= load.size - section.size &&
                delta === section.address - load.address
            );
        });
        if (!mapped || !section.size) {
            throw new Error(`ELF section ${section.name} is outside its load mapping.`);
        }
        return { address: section.address, bytes: bytes.subarray(section.offset, section.offset + section.size) };
    }

    function section(name: string, executable = false) {
        const entry = sections.find(section => section.name === name);
        if (!entry || (entry.flags & 2) === 0 || entry.type === 8) {
            throw new Error(`Missing mapped ELF section ${name}.`);
        }
        if (executable && (entry.type !== 1 || (entry.flags & 4) === 0)) {
            throw new Error(`ELF section ${name} is not executable code.`);
        }
        return mappedSection(entry, executable);
    }

    return {
        machine: data.getUint16(18, true),
        is64Bit,
        sectionTableEnd: sectionTable + sectionStride * sectionCount,
        section,
        dataSegments: loads
            .filter(load => !load.executable)
            .map(load => ({ address: load.address, bytes: bytes.subarray(load.offset, load.offset + load.size) })),
        relocations: sections
            .filter(
                section =>
                    (section.type === 4 || section.type === 0x60000002) && (section.flags & 2) !== 0 && section.size
            )
            .map(section => ({ packed: section.type === 0x60000002, data: view(mappedSection(section).bytes) }))
    };
}
