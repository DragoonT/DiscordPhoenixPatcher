import { type Bytes, byteSequenceOffsets, utf8, view } from "./binary.ts";
import { relativeRelocations } from "./elf-relocations.ts";
import { readElf } from "./elf.ts";
import { readMachO } from "./macho.ts";
import { thumbFunctionLookup, thumbReferences } from "./native-thumb.ts";
import { readPe } from "./pe.ts";

type Elf = Pick<ReturnType<typeof readElf>, "is64Bit" | "dataSegments" | "relocations"> & {
    decodePointer?: (value: bigint) => number;
};
export type Section = ReturnType<ReturnType<typeof readElf>["section"]>;
type CodeRange = { start: number; end: number };

const experiment = "2026-11-phoenix-app-access";

export class MissingPhoenixHostExperimentError extends Error {
    constructor() {
        super(`Missing Phoenix host experiment ${experiment}.`);
    }
}

function experimentSlots(elf: Elf, rodata: Section, relativeType: number | undefined, relocationLimit: number) {
    const name = utf8.encode(experiment);
    const strings = new Set<number>();
    for (const offset of byteSequenceOffsets(rodata.bytes, name)) {
        strings.add(rodata.address + offset);
    }
    if (!strings.size) {
        throw new MissingPhoenixHostExperimentError();
    }

    const width = elf.is64Bit ? 8 : 4;
    const slots = new Set<number>();
    const segments = elf.dataSegments.map(segment => ({ address: segment.address, data: view(segment.bytes) }));

    function hasExperimentLength(data: DataView, offset: number) {
        return (
            data.getUint32(offset + width, true) === name.length &&
            (!elf.is64Bit || data.getUint32(offset + width + 4, true) === 0)
        );
    }

    for (const { address, data } of segments) {
        const alignment = (width - (address % width)) % width;
        for (let offset = alignment; offset <= data.byteLength - 2 * width; offset += width) {
            if (!hasExperimentLength(data, offset)) {
                continue;
            }
            const value = elf.is64Bit ? data.getBigUint64(offset, true) : BigInt(data.getUint32(offset, true));
            const pointer = elf.decodePointer ? elf.decodePointer(value) : Number(value);
            if (strings.has(pointer)) {
                slots.add(address + offset);
            }
        }
    }

    // ELF64 RELA stores some pointers only as relocation addends.
    if (relativeType !== undefined) {
        for (const { address, addend } of relativeRelocations(elf.relocations, relativeType, relocationLimit)) {
            if (!strings.has(addend) || address % width !== 0) {
                continue;
            }
            const mapped = segments.some(segment => {
                const offset = address - segment.address;
                return (
                    offset >= 0 &&
                    offset <= segment.data.byteLength - 2 * width &&
                    hasExperimentLength(segment.data, offset)
                );
            });
            if (mapped) {
                slots.add(address);
            }
        }
    }

    if (!slots.size) {
        throw new Error(`Missing Phoenix host table for experiment ${experiment}.`);
    }
    return slots;
}

export function arm64PcRelativeAddress(instruction: number, pc: number) {
    const immediate = ((instruction >>> 5) & 0x7ffff) * 4 + ((instruction >>> 29) & 3);
    const displacement = (immediate << 11) >> 11;
    return instruction >>> 31 ? pc - (pc % 4096) + displacement * 4096 : pc + displacement;
}

export function* arm64References({ address, bytes }: Section, slots: Set<number>) {
    const code = view(bytes);
    for (let offset = 0; offset <= code.byteLength - 8; offset += 4) {
        const instruction = code.getUint32(offset, true);
        if ((instruction & 0x9f000000) >>> 0 !== 0x90000000) {
            continue;
        }

        // ADRP forms the page address. A nearby ADD or LDR supplies the offset.
        const pc = address + offset;
        const page = arm64PcRelativeAddress(instruction, pc);
        const register = instruction & 31;
        const end = Math.min(offset + 16, code.byteLength - 4);
        for (let next = offset + 4; next <= end; next += 4) {
            const partner = code.getUint32(next, true);
            if (((partner >>> 5) & 31) !== register) {
                continue;
            }

            const displacement = (partner >>> 10) & 0xfff;
            const opcode = (partner & 0xffc00000) >>> 0;
            const target = page + (opcode === 0xf9400000 ? displacement * 8 : displacement);
            if ((opcode === 0x91000000 || opcode === 0xf9400000) && slots.has(target)) {
                yield { start: pc, end: address + next + 4, target };
                break;
            }
        }
    }
}

export function* x64References({ address, bytes }: Section, slots: Set<number>) {
    const code = view(bytes);
    for (const opcode of [0x8b, 0x8d]) {
        for (
            let index = bytes.indexOf(opcode, 1);
            index >= 0 && index <= bytes.length - 6;
            index = bytes.indexOf(opcode, index + 1)
        ) {
            const prefix = bytes[index - 1];
            if ((prefix !== 0x48 && prefix !== 0x4c) || (bytes[index + 1] & 0xc7) !== 5) {
                continue;
            }

            // RIP-relative MOV or LEA addresses are based on the next instruction.
            const pc = address + index - 1;
            const target = pc + 7 + code.getInt32(index + 2, true);
            if (slots.has(target)) {
                yield { start: pc, end: pc + 7, target };
            }
        }
    }
}

export function unwindFunctionLookup(elf: ReturnType<typeof readElf>, code: Section) {
    const table = elf.section(".eh_frame_hdr");
    const entries = view(table.bytes);
    const codeEnd = code.address + code.bytes.length;
    const entrySize = 8;

    // DWARF version 1 with a PC-relative frame pointer and data-relative signed table offsets.
    if (entries.byteLength < 12 || entries.getUint32(0) !== 0x011b033b) {
        throw new Error("Unsupported Phoenix host .eh_frame_hdr encoding.");
    }
    const count = entries.getUint32(8, true);
    if (count > (entries.byteLength - 12) / entrySize) {
        throw new Error("Truncated Phoenix host .eh_frame_hdr.");
    }

    const frame = elf.section(".eh_frame");
    const frameData = view(frame.bytes);
    function startAt(index: number) {
        return table.address + entries.getInt32(12 + index * entrySize, true);
    }

    function endAt(index: number, start: number) {
        const address = table.address + entries.getInt32(16 + index * entrySize, true);
        const offset = address - frame.address;
        if (offset < 0 || offset > frameData.byteLength - 16) {
            throw new Error("Phoenix host function has no .eh_frame record.");
        }
        const size = frameData.getUint32(offset, true);
        const initialLocation = address + 8 + frameData.getInt32(offset + 8, true);
        const length = frameData.getInt32(offset + 12, true);
        if (size < 12 || size > frameData.byteLength - offset - 4 || initialLocation !== start || length <= 0) {
            throw new Error("Unsupported Phoenix host .eh_frame function record.");
        }
        return start + length;
    }

    return (reference: CodeRange, patchSize = 0) => {
        let low = 0;
        let high = count;
        while (low < high) {
            const middle = Math.floor((low + high) / 2);
            if (startAt(middle) <= reference.start) {
                low = middle + 1;
            } else {
                high = middle;
            }
        }

        const index = low - 1;
        if (index < 0) {
            throw new Error("Phoenix host experiment reference has no function boundary.");
        }
        const start = startAt(index);
        const end = endAt(index, start);
        if (start < code.address || end > codeEnd || reference.end > end || start + patchSize > end) {
            throw new Error("Phoenix host experiment reference is outside a patchable function.");
        }
        return { start, end };
    };
}

const patches = new Map([
    [
        "arm64-v8a",
        {
            machine: 0xb7,
            peMachine: 0xaa64,
            machOMachine: 0x0100000c,
            is64Bit: true,
            relativeType: 1027,
            references: arm64References,
            returnTrue: [0x20, 0x00, 0x80, 0x52, 0xc0, 0x03, 0x5f, 0xd6]
        }
    ],
    [
        "armeabi-v7a",
        {
            machine: 0x28,
            peMachine: undefined,
            machOMachine: undefined,
            is64Bit: false,
            relativeType: undefined,
            references: thumbReferences,
            returnTrue: [0x01, 0x20, 0x70, 0x47]
        }
    ],
    [
        "x86_64",
        {
            machine: 0x3e,
            peMachine: 0x8664,
            machOMachine: 0x01000007,
            is64Bit: true,
            relativeType: 8,
            references: x64References,
            returnTrue: [0xb0, 0x01, 0xc3]
        }
    ]
]);

export function readNativeImage(bytes: Bytes) {
    if (bytes[0] === 0x4d && bytes[1] === 0x5a) {
        return { format: "PE" as const, image: readPe(bytes), text: ".text", constants: ".rdata" };
    }
    if (bytes.length >= 4 && view(bytes).getUint32(0, true) === 0xfeedfacf) {
        return {
            format: "Mach-O" as const,
            image: readMachO(bytes),
            text: "__TEXT,__text",
            constants: "__TEXT,__const"
        };
    }
    return { format: "ELF" as const, image: readElf(bytes), text: ".text", constants: ".rodata" };
}

export function patchPhoenixHost(bytes: Bytes, abi: string) {
    const patch = patches.get(abi);
    if (!patch) {
        throw new Error("Unsupported Phoenix host architecture: " + abi);
    }

    const { format, image, text, constants } = readNativeImage(bytes);
    const machine = format === "PE" ? patch.peMachine : format === "Mach-O" ? patch.machOMachine : patch.machine;
    if (image.machine !== machine || image.is64Bit !== patch.is64Bit) {
        throw new Error(`Phoenix host ${format} architecture does not match ${abi}.`);
    }

    const code = image.section(text, true);
    const rodata = image.section(constants);
    let slots: Set<number>;
    let findFunction: (reference: CodeRange, patchSize: number) => number;
    if (format !== "ELF") {
        slots = experimentSlots({ ...image, relocations: [] }, rodata, undefined, 0);
        const findRange = image.functionLookup(code);
        findFunction = (reference, patchSize) => findRange(reference, patchSize).start - code.address;
    } else {
        // Bound packed relocations to one entry per four bytes of the host file.
        slots = experimentSlots(image, rodata, patch.relativeType, Math.floor(bytes.byteLength / 4));
        if (image.is64Bit) {
            const findRange = unwindFunctionLookup(image, code);
            findFunction = (reference, patchSize) => findRange(reference, patchSize).start - code.address;
        } else {
            findFunction = thumbFunctionLookup(image.section(".ARM.exidx"), code);
        }
    }
    let evaluator: number | undefined;
    for (const reference of patch.references(code, slots)) {
        const offset = findFunction(reference, patch.returnTrue.length);
        if (evaluator !== undefined && evaluator !== offset) {
            throw new Error(`Multiple Phoenix host functions reference ${experiment} for ${abi}.`);
        }
        evaluator = offset;
    }
    if (evaluator === undefined) {
        throw new Error(`No Phoenix host function references ${experiment} for ${abi}.`);
    }

    // Rust returns Some(true) as 1 in the low byte of the return register.
    code.bytes.set(patch.returnTrue, evaluator);
    return {
        offset: code.bytes.byteOffset - bytes.byteOffset + evaluator,
        length: patch.returnTrue.length
    };
}
