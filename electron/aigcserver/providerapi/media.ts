import crypto from "node:crypto";
import fs from "node:fs";
import { Apps } from "../../mapi/app";
import { Files } from "../../mapi/file/main";
import { ApiError } from "./http";
import { extOf, isImageFile, stripExt } from "./util";

const runFfmpeg = async (args: string[]): Promise<string> => {
    try {
        return await Apps.spawnBinary("ffmpeg", [
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            ...args,
        ]);
    } catch (e: any) {
        throw new ApiError("vendor", {
            message: "FFmpeg error",
            detail: String(e?.message || e).slice(0, 400),
        });
    }
};

const runFfprobe = async (args: string[]): Promise<string> => {
    try {
        return await Apps.spawnBinary("ffprobe", [
            "-hide_banner",
            "-v",
            "error",
            ...args,
        ]);
    } catch (e: any) {
        throw new ApiError("vendor", {
            message: "FFprobe error",
            detail: String(e?.message || e).slice(0, 400),
        });
    }
};

const probeDuration = async (file: string): Promise<number> => {
    const output = await runFfprobe([
        "-show_entries",
        "format=duration",
        "-of",
        "json",
        file,
    ]);
    try {
        const data = JSON.parse(output);
        const duration = Number(data?.format?.duration);
        return Number.isFinite(duration) ? duration : 0;
    } catch (e) {
        return 0;
    }
};

const fileSize = (file: string): number => {
    try {
        return fs.statSync(file).size;
    } catch (e) {
        return 0;
    }
};

const copyToTemp = async (input: string, ext?: string): Promise<string> => {
    const file = await Files.temp(ext || extOf(input) || "bin", "api-copy");
    fs.copyFileSync(input, file);
    return file;
};

/**
 * 取图片/视频的第一帧。数字人形象在素材库里存的是视频（照片会先被转成
 * 5 秒视频），厂商接口需要图片时统一走这里。
 */
const firstFrame = async (
    input: string,
    option?: { maxEdge?: number },
): Promise<string> => {
    if (!input || !fs.existsSync(input)) {
        throw new ApiError("config", {
            message: "Image not found",
            detail: input,
        });
    }
    if (isImageFile(input)) {
        return input;
    }
    const output = await Files.temp("jpg", "api-frame");
    const maxEdge = option?.maxEdge || 1536;
    await runFfmpeg([
        "-i",
        input,
        "-frames:v",
        "1",
        "-vf",
        `scale='min(${maxEdge},iw)':-2`,
        "-q:v",
        "2",
        output,
    ]);
    return output;
};

const AUDIO_BITRATES = [192, 160, 128, 96, 64, 48, 32];

const toMp3 = async (
    input: string,
    option?: {
        maxBytes?: number;
        maxSeconds?: number;
        bitrate?: number;
    },
): Promise<string> => {
    option = option || {};
    if (!input || !fs.existsSync(input)) {
        throw new ApiError("config", {
            message: "Audio not found",
            detail: input,
        });
    }
    let duration = 0;
    try {
        duration = await probeDuration(input);
    } catch (e) {
        duration = 0;
    }
    const maxSeconds = option.maxSeconds;
    const needTrim = !!(maxSeconds && duration > maxSeconds + 0.05);
    const sameMp3 = extOf(input) === "mp3";
    if (
        sameMp3 &&
        !needTrim &&
        (!option.maxBytes || fileSize(input) <= option.maxBytes)
    ) {
        return input;
    }
    let bitrates = AUDIO_BITRATES;
    if (option.bitrate) {
        bitrates = [
            option.bitrate,
            ...AUDIO_BITRATES.filter((v) => v < option.bitrate!),
        ];
    }
    if (option.maxBytes && duration > 0) {
        const allowed = Math.floor((option.maxBytes * 8) / duration / 1000) - 8;
        const fitting = bitrates.filter((v) => v <= allowed);
        bitrates = fitting.length ? fitting : [bitrates[bitrates.length - 1]];
    }
    const targets: string[] = [];
    for (const bitrate of bitrates) {
        const output = await Files.temp("mp3", "api-audio");
        const args = ["-i", input, "-vn", "-ac", "1", "-ar", "44100"];
        if (maxSeconds) {
            args.push("-t", String(maxSeconds));
        }
        args.push("-c:a", "libmp3lame", "-b:a", `${bitrate}k`, output);
        await runFfmpeg(args);
        if (!option.maxBytes || fileSize(output) <= option.maxBytes) {
            targets.push(output);
            return output;
        }
        targets.push(output);
    }
    for (const file of targets) {
        try {
            fs.unlinkSync(file);
        } catch (e) {
            // ignore
        }
    }
    throw new ApiError("fileTooLarge", {
        detail: `audio ${fileSize(input)} bytes > ${option.maxBytes} bytes`,
    });
};

const padAudioToMin = async (
    input: string,
    minSeconds: number,
): Promise<string> => {
    const duration = await probeDuration(input);
    if (!duration || duration >= minSeconds) {
        return input;
    }
    const output = await Files.temp("mp3", "api-pad");
    await runFfmpeg([
        "-i",
        input,
        "-af",
        "apad",
        "-t",
        String(minSeconds),
        "-c:a",
        "libmp3lame",
        "-b:a",
        "128k",
        output,
    ]);
    return output;
};

const trimAudioToMax = async (
    input: string,
    maxSeconds: number,
): Promise<string> => {
    const duration = await probeDuration(input);
    if (!duration || duration <= maxSeconds) {
        return input;
    }
    const output = await Files.temp("mp3", "api-trim");
    await runFfmpeg([
        "-i",
        input,
        "-t",
        String(maxSeconds),
        "-c:a",
        "libmp3lame",
        "-b:a",
        "128k",
        output,
    ]);
    return output;
};

const prepareAudio = async (
    input: string,
    option?: {
        minSeconds?: number;
        maxSeconds?: number;
        maxBytes?: number;
    },
): Promise<string> => {
    option = option || {};
    let file = input;
    if (option.minSeconds) {
        file = await padAudioToMin(file, option.minSeconds);
    }
    if (option.maxSeconds) {
        file = await trimAudioToMax(file, option.maxSeconds);
    }
    return await toMp3(file, {
        maxBytes: option.maxBytes,
        maxSeconds: option.maxSeconds,
    });
};

const imageMime = (file: string): string => {
    switch (extOf(file)) {
        case "png":
            return "image/png";
        case "webp":
            return "image/webp";
        case "bmp":
            return "image/bmp";
        case "gif":
            return "image/gif";
        default:
            return "image/jpeg";
    }
};

const audioMime = (file: string): string => {
    switch (extOf(file)) {
        case "wav":
            return "audio/wav";
        case "m4a":
            return "audio/mp4";
        case "aac":
            return "audio/aac";
        case "flac":
            return "audio/flac";
        case "ogg":
            return "audio/ogg";
        default:
            return "audio/mpeg";
    }
};

const bufferToDataUri = (buffer: Buffer, mime: string): string => {
    return `data:${mime};base64,${buffer.toString("base64")}`;
};

const fileToDataUri = (file: string, mime?: string): string => {
    return bufferToDataUri(fs.readFileSync(file), mime || imageMime(file));
};

/**
 * 图片转 Data URI；超过厂商上限时逐档缩小/压缩。
 */
const imageToDataUri = async (
    input: string,
    option?: { maxBytes?: number; maxEdge?: number; forceJpeg?: boolean },
): Promise<string> => {
    const maxBytes = option?.maxBytes || 10 * 1024 * 1024;
    const source = isImageFile(input) ? input : await firstFrame(input);
    if (!option?.forceJpeg && fileSize(source) <= maxBytes) {
        return fileToDataUri(source);
    }
    const edges = [option?.maxEdge || 2048, 1536, 1024, 768, 512].filter(
        (v, i, list) => list.indexOf(v) === i && v >= 256,
    );
    for (const edge of edges) {
        for (const quality of [3, 5, 8, 12]) {
            const output = await Files.temp("jpg", "api-image");
            await runFfmpeg([
                "-i",
                source,
                "-vf",
                `scale='min(${edge},iw)':-2`,
                "-q:v",
                String(quality),
                output,
            ]);
            if (fileSize(output) <= maxBytes) {
                return fileToDataUri(output, "image/jpeg");
            }
            try {
                fs.unlinkSync(output);
            } catch (e) {
                // ignore
            }
        }
    }
    throw new ApiError("fileTooLarge", {
        detail: `image ${fileSize(source)} bytes > ${maxBytes} bytes`,
    });
};

const sha256File = async (file: string): Promise<string> => {
    return await new Promise<string>((resolve, reject) => {
        const hash = crypto.createHash("sha256");
        const stream = fs.createReadStream(file);
        stream.on("data", (chunk) => hash.update(chunk));
        stream.on("end", () => resolve(hash.digest("hex")));
        stream.on("error", reject);
    });
};

const sha256Text = (text: string): string => {
    return crypto.createHash("sha256").update(text).digest("hex");
};

const tempFile = async (
    ext: string,
    prefix: string = "api",
): Promise<string> => {
    return await Files.temp(ext, prefix);
};

const writeBase64 = async (
    base64: string,
    ext: string,
    prefix: string = "api",
): Promise<string> => {
    const file = await Files.temp(ext, prefix);
    fs.writeFileSync(file, Buffer.from(base64, "base64"));
    return file;
};

const writeBuffer = async (
    buffer: Buffer,
    ext: string,
    prefix: string = "api",
): Promise<string> => {
    const file = await Files.temp(ext, prefix);
    fs.writeFileSync(file, buffer);
    return file;
};

const baseName = (file: string): string => {
    return (file.split(/[/\\]/).pop() || "file").replace(/\.[^.]+$/, "");
};

export const Media = {
    runFfmpeg,
    runFfprobe,
    probeDuration,
    firstFrame,
    toMp3,
    padAudioToMin,
    trimAudioToMax,
    prepareAudio,
    imageMime,
    audioMime,
    bufferToDataUri,
    fileToDataUri,
    imageToDataUri,
    sha256File,
    sha256Text,
    copyToTemp,
    tempFile,
    writeBase64,
    writeBuffer,
    fileSize,
    baseName,
    stripExt,
};
