import type { Bytes } from "./binary.ts";
import { readElfCode } from "./elf.ts";

type ApplyPatch = () => void;

function matchArm64(data: DataView, offset: number): ApplyPatch | undefined {
    // ldrb wValue, [xPointer, #0x10]; cmp wValue, #2; cset wResult, ne
    const load = data.getUint32(offset, true);
    if ((load & 0xfffffc00) !== 0x39404000) {
        return;
    }

    const value = load & 0x1f;
    const compare = data.getUint32(offset + 4, true);
    const set = data.getUint32(offset + 8, true);
    if (compare !== (0x7100081f | (value << 5)) || (set & 0xffffffe0) !== 0x1a9f07e0) {
        return;
    }

    // Both fallback paths write zero to the same result register.
    const zero = 0x2a1f03e0 | (set & 0x1f);
    if (
        data.getUint32(offset + 12, true) !== 0x14000004 ||
        data.getUint32(offset + 16, true) !== zero ||
        data.getUint32(offset + 20, true) >>> 26 !== 0b000101 ||
        data.getUint32(offset + 24, true) !== zero
    ) {
        return;
    }

    return () => data.setUint32(offset + 8, zero, true);
}

function matchThumb(data: DataView, offset: number): ApplyPatch | undefined {
    // ldrb rValue, [rPointer, #8]; subs rResult, rValue, #2; it ne
    const load = data.getUint16(offset, true);
    if ((load & 0xffc0) !== 0x7a00) {
        return;
    }

    const subtract = data.getUint16(offset + 2, true);
    const value = load & 7;
    if ((subtract & 0xfff8) !== (0x1e80 | (value << 3)) || data.getUint16(offset + 4, true) !== 0xbf18) {
        return;
    }

    // movne rResult, #1; b; movs rResult, #0
    const zero = 0x2000 | ((subtract & 7) << 8);
    if (
        data.getUint16(offset + 6, true) !== (zero | 1) ||
        data.getUint16(offset + 8, true) !== 0xe002 ||
        data.getUint16(offset + 10, true) !== zero
    ) {
        return;
    }

    return () => data.setUint16(offset + 6, zero, true);
}

function matchX64(data: DataView, offset: number): ApplyPatch | undefined {
    // cmpb $2, 0x10(%base), including the SIB byte for rsp and r12.
    if (data.getUint8(offset) !== 0x80) {
        return;
    }
    const addressing = data.getUint8(offset + 1);
    if ((addressing & 0xf8) !== 0x78) {
        return;
    }

    let operand = offset + 2;
    if (addressing === 0x7c) {
        if (data.getUint8(operand) !== 0x24) {
            return;
        }
        operand++;
    }
    if (data.getUint16(operand, true) !== 0x0210) {
        return;
    }

    const start = operand + 2;
    const prefix = data.getUint8(start);
    const hasRex = prefix === 0x40 || prefix === 0x41;
    const opcode = start + Number(hasRex);
    const destination = data.getUint8(opcode + 2);
    if (data.getUint16(opcode, false) !== 0x0f95 || (destination & 0xf8) !== 0xc0) {
        return;
    }

    // setne is followed by a jump over two fallback paths that zero its result.
    const register = destination & 7;
    const extended = prefix === 0x41;
    // Without REX, byte registers 4–7 are the high bytes of registers 0–3.
    const fullRegister = hasRex ? register : register & 3;
    const xor = 0xc031 | (fullRegister << 8) | (fullRegister << 11);
    const xorSize = extended ? 3 : 2;
    const jump = opcode + 3;
    const firstZero = jump + 2;
    const secondJump = firstZero + xorSize;
    const secondZero = secondJump + 2;

    if (
        secondZero + xorSize > data.byteLength ||
        data.getUint8(jump) !== 0xeb ||
        data.getUint8(jump + 1) !== 2 * xorSize + 2 ||
        data.getUint8(secondJump) !== 0xeb
    ) {
        return;
    }
    for (const zero of [firstZero, secondZero]) {
        if (extended && data.getUint8(zero) !== 0x45) {
            return;
        }
        if (data.getUint16(zero + Number(extended), true) !== xor) {
            return;
        }
    }

    // Keep the SETNE prefix, write zero to its byte register, and pad with NOP.
    return () => {
        data.setUint8(opcode, 0xb0 | register);
        data.setUint8(opcode + 1, 0);
        data.setUint8(opcode + 2, 0x90);
    };
}

const patches = new Map([
    ["arm64-v8a", { machine: 0xb7, is64Bit: true, alignment: 4, minimumSize: 28, match: matchArm64 }],
    ["armeabi-v7a", { machine: 0x28, is64Bit: false, alignment: 2, minimumSize: 12, match: matchThumb }],
    ["x86_64", { machine: 0x3e, is64Bit: true, alignment: 1, minimumSize: 15, match: matchX64 }]
]);

export function patchPhoenixHost(bytes: Bytes, abi: string) {
    const patch = patches.get(abi);
    if (!patch) {
        throw new Error("Unsupported Phoenix host architecture: " + abi);
    }
    const { machine, is64Bit, code } = readElfCode(bytes);
    if (machine !== patch.machine || is64Bit !== patch.is64Bit) {
        throw new Error("Phoenix host ELF architecture does not match " + abi + ".");
    }

    let apply: ApplyPatch | undefined;
    for (const section of code) {
        for (let offset = 0; offset <= section.byteLength - patch.minimumSize; offset += patch.alignment) {
            const match = patch.match(section, offset);
            if (!match) {
                continue;
            }
            if (apply) {
                throw new Error("Multiple Phoenix host patch sites found for " + abi + ".");
            }
            apply = match;
        }
    }
    if (!apply) {
        throw new Error("No Phoenix host patch site found for " + abi + " in this build.");
    }
    apply();
}
