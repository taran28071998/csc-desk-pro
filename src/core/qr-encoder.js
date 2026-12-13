/**
 * Lightweight 100% Offline ISO/IEC 18004 QR Code Matrix Generator (Byte Mode, ECC Level M, Versions 1-10)
 * Zero external CDN dependencies — ideal for UPI, Wi-Fi, vCard, and URL generation.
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
  return (a === 0 || b === 0) ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(ecCount) {
  let poly = [1];
  for (let i = 0; i < ecCount; i++) {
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

function rsEncode(data, ecCount) {
  const gen = rsGeneratorPoly(ecCount);
  const res = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ res[0];
    res.copyWithin(0, 1);
    res[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j++) {
        res[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return res;
}

// ISO/IEC 18004 ECC Level M parameters for Versions 1..10: [ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data]
const VERSION_SPEC_M = [
  null,
  [10, 1, 16, 0, 0],  // V1 (21x21)
  [16, 1, 28, 0, 0],  // V2 (25x25)
  [26, 1, 44, 0, 0],  // V3 (29x29)
  [18, 2, 32, 0, 0],  // V4 (33x33)
  [24, 2, 43, 0, 0],  // V5 (37x37)
  [16, 4, 27, 0, 0],  // V6 (41x41)
  [18, 4, 31, 0, 0],  // V7 (45x45)
  [22, 2, 38, 2, 39], // V8 (49x49)
  [22, 3, 36, 2, 37], // V9 (53x53)
  [26, 4, 43, 1, 44]  // V10 (57x57)
];

const ALIGN_POS = [
  null,
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50]
];

function computeFormatBits(maskIdx) {
  // ECC Level M = 00 -> data = (0 << 3) | maskIdx
  const data = maskIdx & 7;
  let bits = data << 10;
  for (let i = 4; i >= 0; i--) {
    if (bits & (1 << (i + 10))) bits ^= (0x537 << i);
  }
  return ((data << 10) | bits) ^ 0x5412;
}

function computeVersionBits(ver) {
  let bits = ver << 12;
  for (let i = 5; i >= 0; i--) {
    if (bits & (1 << (i + 12))) bits ^= (0x1f25 << i);
  }
  return (ver << 12) | bits;
}

function encodeBytesToCodewords(bytes) {
  let ver = 1;
  for (; ver <= 10; ver++) {
    const [, g1b, g1d, g2b, g2d] = VERSION_SPEC_M[ver];
    const totalDataBytes = g1b * g1d + g2b * g2d;
    const lenBits = ver >= 10 ? 16 : 8;
    const maxPayload = Math.floor((totalDataBytes * 8 - 4 - lenBits) / 8);
    if (bytes.length <= maxPayload) break;
  }
  if (ver > 10) ver = 10;

  const [ecPerBlock, g1b, g1d, g2b, g2d] = VERSION_SPEC_M[ver];
  const totalDataBytes = g1b * g1d + g2b * g2d;
  const lenBits = ver >= 10 ? 16 : 8;
  const maxBytes = Math.min(bytes.length, Math.floor((totalDataBytes * 8 - 4 - lenBits) / 8));

  const bitBuf = [];
  const pushBits = (val, count) => {
    for (let i = count - 1; i >= 0; i--) bitBuf.push((val >> i) & 1);
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(maxBytes, lenBits);
  for (let i = 0; i < maxBytes; i++) pushBits(bytes[i], 8);

  const capBits = totalDataBytes * 8;
  pushBits(0, Math.min(4, capBits - bitBuf.length));
  while (bitBuf.length % 8 !== 0) bitBuf.push(0);

  let padToggle = 0;
  while (bitBuf.length < capBits) {
    pushBits(padToggle === 0 ? 0xec : 0x11, 8);
    padToggle ^= 1;
  }

  const dataBytes = new Uint8Array(totalDataBytes);
  for (let i = 0; i < totalDataBytes; i++) {
    let b = 0;
    for (let k = 0; k < 8; k++) b = (b << 1) | bitBuf[i * 8 + k];
    dataBytes[i] = b;
  }

  // Split into RS blocks & compute EC codewords
  const blocks = [];
  const ecBlocks = [];
  let off = 0;
  for (let i = 0; i < g1b; i++) {
    const slice = dataBytes.subarray(off, off + g1d);
    blocks.push(slice);
    ecBlocks.push(rsEncode(slice, ecPerBlock));
    off += g1d;
  }
  for (let i = 0; i < g2b; i++) {
    const slice = dataBytes.subarray(off, off + g2d);
    blocks.push(slice);
    ecBlocks.push(rsEncode(slice, ecPerBlock));
    off += g2d;
  }

  // Interleave data codewords, then EC codewords
  const out = [];
  const maxDataLen = Math.max(g1d, g2d);
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of blocks) {
      if (i < blk.length) out.push(blk[i]);
    }
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const ec of ecBlocks) out.push(ec[i]);
  }
  return { ver, codewords: out };
}

function buildFunctionGrid(ver) {
  const size = ver * 4 + 17;
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));
  const vals = Array.from({ length: size }, () => new Uint8Array(size));

  const setFunc = (r, c, v) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      isFunc[r][c] = 1;
      vals[r][c] = v ? 1 : 0;
    }
  };

  const drawFinder = (top, left) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr, c = left + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const on = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6 &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFunc(r, c, on ? 1 : 0);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0 ? 1 : 0);
    setFunc(i, 6, i % 2 === 0 ? 1 : 0);
  }

  // Alignment patterns
  const centers = ALIGN_POS[ver];
  for (const cr of centers) {
    for (const cc of centers) {
      if ((cr === 6 && cc === 6) || (cr === 6 && cc === size - 7) || (cr === size - 7 && cc === 6)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const on = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setFunc(cr + dr, cc + dc, on ? 1 : 0);
        }
      }
    }
  }

  // Dark module + reserve format areas
  setFunc(ver * 4 + 9, 8, 1);
  for (let i = 0; i < 9; i++) {
    if (!isFunc[8][i]) setFunc(8, i, 0);
    if (!isFunc[i][8]) setFunc(i, 8, 0);
  }
  for (let i = 0; i < 8; i++) {
    if (!isFunc[8][size - 1 - i]) setFunc(8, size - 1 - i, 0);
    if (!isFunc[size - 1 - i][8]) setFunc(size - 1 - i, 8, 0);
  }

  // Reserve & write Version Info (V7+)
  if (ver >= 7) {
    const vBits = computeVersionBits(ver);
    for (let i = 0; i < 18; i++) {
      const bit = (vBits >> i) & 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }

  return { size, isFunc, vals };
}

function drawFormatInfo(grid, maskIdx) {
  const { size, vals } = grid;
  const fBits = computeFormatBits(maskIdx);
  for (let i = 0; i < 15; i++) {
    const bit = (fBits >> i) & 1;
    // Left / top copy
    if (i < 6) vals[i][8] = bit;
    else if (i < 8) vals[i + 1][8] = bit;
    else vals[size - 15 + i][8] = bit;

    if (i < 8) vals[8][size - 1 - i] = bit;
    else if (i < 9) vals[8][7] = bit;
    else vals[8][14 - i] = bit;
  }
}

function maskCond(maskIdx, r, c) {
  switch (maskIdx) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2 + (r * c) % 3) === 0;
    case 6: return (((r * c) % 2 + (r * c) % 3) % 2) === 0;
    case 7: return (((r + c) % 2 + (r * c) % 3) % 2) === 0;
    default: return false;
  }
}

function calcPenalty(size, m) {
  let pen = 0;
  // Rule 1: 5+ adjacent same color
  for (let r = 0; r < size; r++) {
    let runC = 1;
    for (let c = 1; c < size; c++) {
      if (m[r][c] === m[r][c - 1]) {
        runC++;
        if (runC === 5) pen += 3;
        else if (runC > 5) pen += 1;
      } else runC = 1;
    }
  }
  for (let c = 0; c < size; c++) {
    let runR = 1;
    for (let r = 1; r < size; r++) {
      if (m[r][c] === m[r - 1][c]) {
        runR++;
        if (runR === 5) pen += 3;
        else if (runR > 5) pen += 1;
      } else runR = 1;
    }
  }
  // Rule 2: 2x2 blocks
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = m[r][c];
      if (v === m[r][c + 1] && v === m[r + 1][c] && v === m[r + 1][c + 1]) pen += 3;
    }
  }
  return pen;
}

export function generateQrMatrix(text) {
  const bytes = new TextEncoder().encode(String(text || 'https://example.com'));
  const { ver, codewords } = encodeBytesToCodewords(bytes);
  const grid = buildFunctionGrid(ver);
  const { size, isFunc } = grid;

  // Zigzag placement of data bits
  const baseData = Array.from({ length: size }, (_, r) => new Uint8Array(grid.vals[r]));
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        const upward = ((right + 1) & 2) === 0;
        const r = upward ? size - 1 - vert : vert;
        if (!isFunc[r][c] && bitIdx < totalBits) {
          const bit = (codewords[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
          baseData[r][c] = bit;
          bitIdx++;
        }
      }
    }
  }

  let bestMask = 0;
  let bestScore = Infinity;
  let bestMat = null;

  for (let maskIdx = 0; maskIdx < 8; maskIdx++) {
    const candidate = baseData.map((row, r) => {
      const copy = new Uint8Array(row);
      for (let c = 0; c < size; c++) {
        if (!isFunc[r][c] && maskCond(maskIdx, r, c)) copy[c] ^= 1;
      }
      return copy;
    });
    drawFormatInfo({ size, vals: candidate }, maskIdx);
    const sc = calcPenalty(size, candidate);
    if (sc < bestScore) {
      bestScore = sc;
      bestMask = maskIdx;
      bestMat = candidate;
    }
  }

  return { version: ver, size, mask: bestMask, matrix: bestMat };
}

export function drawQrToCanvas(canvas, text, { sizePx = 420, fg = '#0f172a', bg = '#ffffff', quietModules = 4 } = {}) {
  const { size, matrix } = generateQrMatrix(text);
  const total = size + quietModules * 2;
  const cell = Math.max(2, Math.floor(sizePx / total));
  const actual = total * cell;
  canvas.width = actual;
  canvas.height = actual;
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, actual, actual);
  ctx.fillStyle = fg;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (matrix[r][c]) {
        ctx.fillRect((c + quietModules) * cell, (r + quietModules) * cell, cell, cell);
      }
    }
  }
  return { version: size, sizePx: actual };
}
