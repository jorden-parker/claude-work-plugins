import { inflateSync } from 'node:zlib';
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_DIMENSION = 8192;
const MAX_PIXELS = 25_000_000;
const MAX_COMPRESSED_BYTES = 64 * 1024 * 1024;
const MAX_INFLATED_BYTES = 100 * 1024 * 1024;
const paethPredictor = (left, up, upLeft) => {
    const initial = left + up - upLeft;
    const distLeft = Math.abs(initial - left);
    const distUp = Math.abs(initial - up);
    const distUpLeft = Math.abs(initial - upLeft);
    if (distLeft <= distUp && distLeft <= distUpLeft)
        return left;
    if (distUp <= distUpLeft)
        return up;
    return upLeft;
};
const unfilterScanlines = (inflated, width, height, bpp) => {
    const stride = width * bpp;
    const expectedLength = height * (1 + stride);
    if (inflated.length !== expectedLength) {
        throw new Error(`PNG data length mismatch: expected ${expectedLength}, got ${inflated.length}.`);
    }
    const output = new Uint8Array(height * stride);
    let inOffset = 0;
    for (let y = 0; y < height; y += 1) {
        const filter = inflated[inOffset];
        inOffset += 1;
        const rowStart = y * stride;
        const prevStart = rowStart - stride;
        for (let x = 0; x < stride; x += 1) {
            const raw = inflated[inOffset + x];
            const left = x >= bpp ? output[rowStart + x - bpp] : 0;
            const up = y > 0 ? output[prevStart + x] : 0;
            const upLeft = y > 0 && x >= bpp ? output[prevStart + x - bpp] : 0;
            let value;
            switch (filter) {
                case 0:
                    value = raw;
                    break;
                case 1:
                    value = (raw + left) & 0xff;
                    break;
                case 2:
                    value = (raw + up) & 0xff;
                    break;
                case 3:
                    value = (raw + ((left + up) >> 1)) & 0xff;
                    break;
                case 4:
                    value = (raw + paethPredictor(left, up, upLeft)) & 0xff;
                    break;
                default:
                    throw new Error(`Unsupported PNG scanline filter: ${filter}.`);
            }
            output[rowStart + x] = value;
        }
        inOffset += stride;
    }
    return output;
};
export const decodePng = (buffer) => {
    if (!Buffer.isBuffer(buffer) || buffer.length < 33) {
        throw new Error('Invalid PNG buffer.');
    }
    if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
        throw new Error('Invalid PNG signature.');
    }
    let offset = 8;
    let width = 0;
    let height = 0;
    let colorType = -1;
    let sawIhdr = false;
    let sawIend = false;
    const idatChunks = [];
    let idatBytes = 0;
    while (offset + 12 <= buffer.length) {
        const length = buffer.readUInt32BE(offset);
        const type = buffer.toString('ascii', offset + 4, offset + 8);
        const dataStart = offset + 8;
        const dataEnd = dataStart + length;
        if (dataEnd + 4 > buffer.length) {
            throw new Error(`Truncated PNG chunk: ${type}.`);
        }
        if (!sawIhdr && type !== 'IHDR') {
            throw new Error('PNG must start with an IHDR chunk.');
        }
        if (type === 'IHDR') {
            if (sawIhdr || length !== 13) {
                throw new Error('Invalid PNG IHDR chunk.');
            }
            width = buffer.readUInt32BE(dataStart);
            height = buffer.readUInt32BE(dataStart + 4);
            const bitDepth = buffer.readUInt8(dataStart + 8);
            colorType = buffer.readUInt8(dataStart + 9);
            const compression = buffer.readUInt8(dataStart + 10);
            const filter = buffer.readUInt8(dataStart + 11);
            const interlace = buffer.readUInt8(dataStart + 12);
            if (width < 1 || height < 1 || width > MAX_DIMENSION || height > MAX_DIMENSION || width * height > MAX_PIXELS) {
                throw new Error(`PNG dimensions out of bounds: ${width}x${height}.`);
            }
            if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6) || compression !== 0 || filter !== 0 || interlace !== 0) {
                throw new Error('Only non-interlaced 8-bit RGB/RGBA PNG images are supported.');
            }
            sawIhdr = true;
        }
        else if (type === 'IDAT') {
            idatBytes += length;
            if (idatBytes > MAX_COMPRESSED_BYTES) {
                throw new Error('PNG image data exceeds maximum compressed size.');
            }
            idatChunks.push(buffer.subarray(dataStart, dataEnd));
        }
        else if (type === 'IEND') {
            sawIend = true;
            break;
        }
        offset = dataEnd + 4;
    }
    if (!sawIhdr || !sawIend || idatChunks.length === 0) {
        throw new Error('Incomplete PNG stream.');
    }
    const bpp = colorType === 6 ? 4 : 3;
    const expectedInflated = height * (1 + width * bpp);
    if (expectedInflated > MAX_INFLATED_BYTES) {
        throw new Error('PNG image exceeds maximum decoded size.');
    }
    const inflated = inflateSync(Buffer.concat(idatChunks, idatBytes), { maxOutputLength: MAX_INFLATED_BYTES });
    const rawPixels = unfilterScanlines(inflated, width, height, bpp);
    if (bpp === 4) {
        return { width, height, rgba: rawPixels };
    }
    const rgba = new Uint8Array(width * height * 4);
    for (let src = 0, dst = 0; src < rawPixels.length; src += 3, dst += 4) {
        rgba[dst] = rawPixels[src];
        rgba[dst + 1] = rawPixels[src + 1];
        rgba[dst + 2] = rawPixels[src + 2];
        rgba[dst + 3] = 255;
    }
    return { width, height, rgba };
};
export const diffPngBuffers = (beforeBuf, afterBuf, { threshold = 8 } = {}) => {
    if (!Number.isFinite(threshold) || threshold < 0 || threshold > 255) {
        throw new Error('Diff threshold must be between 0 and 255.');
    }
    const before = decodePng(beforeBuf);
    const after = decodePng(afterBuf);
    const maxWidth = Math.max(before.width, after.width);
    const maxHeight = Math.max(before.height, after.height);
    const sizeChanged = before.width !== after.width || before.height !== after.height;
    const totalPixels = maxWidth * maxHeight;
    let changedPixels = 0;
    let minX = maxWidth;
    let minY = maxHeight;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < maxHeight; y += 1) {
        const inBeforeY = y < before.height;
        const inAfterY = y < after.height;
        const beforeRow = y * before.width * 4;
        const afterRow = y * after.width * 4;
        for (let x = 0; x < maxWidth; x += 1) {
            let changed;
            if (!inBeforeY || !inAfterY || x >= before.width || x >= after.width) {
                changed = true;
            }
            else {
                const bi = beforeRow + x * 4;
                const ai = afterRow + x * 4;
                const delta = Math.max(Math.abs(before.rgba[bi] - after.rgba[ai]), Math.abs(before.rgba[bi + 1] - after.rgba[ai + 1]), Math.abs(before.rgba[bi + 2] - after.rgba[ai + 2]), Math.abs(before.rgba[bi + 3] - after.rgba[ai + 3]));
                changed = delta > threshold;
            }
            if (changed) {
                changedPixels += 1;
                if (x < minX)
                    minX = x;
                if (y < minY)
                    minY = y;
                if (x > maxX)
                    maxX = x;
                if (y > maxY)
                    maxY = y;
            }
        }
    }
    return {
        beforeWidth: before.width,
        beforeHeight: before.height,
        afterWidth: after.width,
        afterHeight: after.height,
        sizeChanged,
        totalPixels,
        changedPixels,
        changedPercent: totalPixels === 0 ? 0 : Math.round((changedPixels / totalPixels) * 10000) / 100,
        boundingBox: changedPixels === 0
            ? null
            : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 },
    };
};
