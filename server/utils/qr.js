/**
 * Pure-JS QR Code SVG Generator (Zero External Dependencies)
 * Generates standard QR Code (Version 3-L / 4-L Byte Mode with Reed-Solomon ECC) for short asset URLs/tokens.
 */

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
    let x = 1;
    for (let i = 0; i < 255; i++) {
        GF_EXP[i] = x;
        GF_LOG[x] = i;
        x <<= 1;
        if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
        const next = new Array(poly.length + 1).fill(0);
        const factor = GF_EXP[i];
        for (let j = 0; j < poly.length; j++) {
            next[j] ^= poly[j];
            next[j + 1] ^= gfMul(poly[j], factor);
        }
        poly = next;
    }
    return poly;
}

function rsRemainder(data, ecCount) {
    const gen = rsGeneratorPoly(ecCount);
    const res = new Array(data.length + ecCount).fill(0);
    for (let i = 0; i < data.length; i++) res[i] = data[i];
    for (let i = 0; i < data.length; i++) {
        const coef = res[i];
        if (coef !== 0) {
            for (let j = 1; j < gen.length; j++) {
                res[i + j] ^= gfMul(gen[j], coef);
            }
        }
    }
    return res.slice(data.length);
}

// Version 4-L (33x33): 80 data codewords, 20 EC codewords (1 block, max 78 bytes)
// Version 5-L (37x37): 108 data codewords, 26 EC codewords (1 block, max 106 bytes)
function encodeDataBytes(text) {
    const bytes = Buffer.from(String(text), 'utf8');
    const useV5 = bytes.length > 78;
    if (bytes.length > 106) {
        throw new Error('QR payload too long');
    }
    const version = useV5 ? 5 : 4;
    const totalData = useV5 ? 108 : 80;
    const ecCount = useV5 ? 26 : 20;

    const bits = [];
    const pushBits = (val, len) => {
        for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
    };

    pushBits(0b0100, 4); // Byte mode
    pushBits(bytes.length, 8);
    for (const b of bytes) pushBits(b, 8);

    const maxBits = totalData * 8;
    const termLen = Math.min(4, maxBits - bits.length);
    pushBits(0, termLen);
    while (bits.length % 8 !== 0) bits.push(0);

    const codewords = [];
    for (let i = 0; i < bits.length; i += 8) {
        let byteVal = 0;
        for (let j = 0; j < 8; j++) byteVal = (byteVal << 1) | bits[i + j];
        codewords.push(byteVal);
    }
    const padBytes = [0xec, 0x11];
    let padIdx = 0;
    while (codewords.length < totalData) {
        codewords.push(padBytes[padIdx++ % 2]);
    }

    const ec = rsRemainder(codewords, ecCount);
    return { version, fullCodewords: codewords.concat(ec) };
}

function buildMatrix(text) {
    const { version, fullCodewords } = encodeDataBytes(text);
    const size = version * 4 + 17;
    const grid = Array.from({ length: size }, () => new Array(size).fill(null));
    const reserved = Array.from({ length: size }, () => new Array(size).fill(false));

    const setModule = (r, c, val, isRes = true) => {
        if (r < 0 || c < 0 || r >= size || c >= size) return;
        grid[r][c] = val ? 1 : 0;
        if (isRes) reserved[r][c] = true;
    };

    const placeFinder = (r0, c0) => {
        for (let dr = -1; dr <= 7; dr++) {
            for (let dc = -1; dc <= 7; dc++) {
                const r = r0 + dr;
                const c = c0 + dc;
                if (r < 0 || c < 0 || r >= size || c >= size) continue;
                const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
                const dark = inBox && (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
                setModule(r, c, dark);
            }
        }
    };

    placeFinder(0, 0);
    placeFinder(0, size - 7);
    placeFinder(size - 7, 0);

    // Alignment pattern for V4 (center 26) or V5 (center 30)
    const alignPos = version === 5 ? 30 : 26;
    for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
            const dark = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
            setModule(alignPos + dr, alignPos + dc, dark);
        }
    }

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
        if (!reserved[6][i]) setModule(6, i, i % 2 === 0);
        if (!reserved[i][6]) setModule(i, 6, i % 2 === 0);
    }

    // Dark module + reserve format info
    setModule(size - 8, 8, true);
    for (let i = 0; i < 9; i++) {
        if (!reserved[8][i]) reserved[8][i] = true;
        if (!reserved[i][8]) reserved[i][8] = true;
    }
    for (let i = 0; i < 8; i++) {
        reserved[8][size - 1 - i] = true;
        reserved[size - 1 - i][8] = true;
    }

    // Place data bits (mask 0: (r + c) % 2 === 0)
    const allBits = [];
    for (const cw of fullCodewords) {
        for (let b = 7; b >= 0; b--) allBits.push((cw >> b) & 1);
    }

    let bitIdx = 0;
    let dir = -1;
    for (let col = size - 1; col > 0; col -= 2) {
        if (col === 6) col--;
        for (let step = 0; step < size; step++) {
            const r = dir === -1 ? (size - 1 - step) : step;
            for (const dc of [0, -1]) {
                const c = col + dc;
                if (!reserved[r][c]) {
                    const bit = bitIdx < allBits.length ? allBits[bitIdx++] : 0;
                    const masked = ((r + c) % 2 === 0) ? (bit ^ 1) : bit;
                    grid[r][c] = masked;
                }
            }
        }
        dir *= -1;
    }

    // Format string for Level L (01) + Mask 0 (000) -> 111011111000100
    const fmt = '111011111000100'.split('').map(Number);
    const coords1 = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
    const coords2 = [
        [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8], [size - 5, 8], [size - 6, 8], [size - 7, 8],
        [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5], [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1]
    ];
    for (let i = 0; i < 15; i++) {
        grid[coords1[i][0]][coords1[i][1]] = fmt[i];
        grid[coords2[i][0]][coords2[i][1]] = fmt[i];
    }

    return grid;
}

function generateQrSvg(text, scale = 5, margin = 2) {
    const grid = buildMatrix(text);
    const dim = grid.length;
    const total = (dim + margin * 2) * scale;
    let paths = '';
    for (let r = 0; r < dim; r++) {
        for (let c = 0; c < dim; c++) {
            if (grid[r][c] === 1) {
                const x = (c + margin) * scale;
                const y = (r + margin) * scale;
                paths += `M${x},${y}h${scale}v${scale}h-${scale}z`;
            }
        }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${total}" height="${total}" role="img" aria-label="Asset QR Code"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${paths}" fill="#111827"/></svg>`;
}

module.exports = { generateQrSvg };
