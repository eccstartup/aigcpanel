import crypto from "node:crypto";

export const randomId = (): string => crypto.randomUUID();

export const truncate = (text: any, length: number = 300): string => {
    const value = typeof text === "string" ? text : JSON.stringify(text);
    if (!value) {
        return "";
    }
    return value.length > length ? value.slice(0, length) + "…" : value;
};

/** 日志脱敏：密钥字段与 URL 里的 key/token 参数 */
const SECRET_KEY_RE =
    /(api[_-]?key|apikey|secret|token|password|authorization|xi-api-key|x-api-key|x-goog-api-key)/i;

export const maskValue = (value: string): string => {
    if (!value) {
        return "";
    }
    if (value.length <= 8) {
        return "***";
    }
    return value.slice(0, 4) + "***" + value.slice(-4);
};

export const maskObject = (value: any, depth: number = 0): any => {
    if (depth > 6) {
        return "…";
    }
    if (Array.isArray(value)) {
        return value.map((item) => maskObject(item, depth + 1));
    }
    if (value && typeof value === "object") {
        const result: any = {};
        for (const key of Object.keys(value)) {
            if (SECRET_KEY_RE.test(key)) {
                result[key] = "***";
            } else if (
                typeof value[key] === "string" &&
                /key=|token=/i.test(key)
            ) {
                result[key] = "***";
            } else {
                result[key] = maskObject(value[key], depth + 1);
            }
        }
        return result;
    }
    if (typeof value === "string") {
        return value.replace(/([?&](?:key|token|api_key)=)[^&]+/gi, "$1***");
    }
    return value;
};

export const urlHost = (url: string): string => {
    try {
        return new URL(url).host;
    } catch (e) {
        return "";
    }
};

export const sleep = async (
    ms: number,
    signal?: AbortSignal,
): Promise<void> => {
    if (ms <= 0) {
        return;
    }
    await new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
            reject(abortError());
            return;
        }
        const timer = setTimeout(() => {
            if (signal) {
                signal.removeEventListener("abort", onAbort);
            }
            resolve();
        }, ms);
        const onAbort = () => {
            clearTimeout(timer);
            reject(abortError());
        };
        if (signal) {
            signal.addEventListener("abort", onAbort, { once: true });
        }
    });
};

export const abortError = (): Error => {
    const error = new Error("Aborted");
    error.name = "AbortError";
    return error;
};

export const isAbortError = (e: any): boolean => {
    return (
        !!e &&
        (e.name === "AbortError" ||
            e.name === "CanceledError" ||
            e.code === "ERR_CANCELED" ||
            /aborted|canceled/i.test(String(e.message || "")))
    );
};

export const paramValue = (
    data: any,
    name: string,
    fallback: any = undefined,
) => {
    const param = data && data.param ? data.param : {};
    const value = param[name];
    if (value === undefined || value === null || value === "") {
        return fallback;
    }
    return value;
};

export const paramString = (
    data: any,
    name: string,
    fallback: string = "",
): string => {
    const value = paramValue(data, name, fallback);
    if (value === undefined || value === null) {
        return fallback;
    }
    return String(value);
};

export const paramNumber = (
    data: any,
    name: string,
    fallback: number,
    min?: number,
    max?: number,
): number => {
    let value = Number(paramValue(data, name, fallback));
    if (!Number.isFinite(value)) {
        value = fallback;
    }
    if (typeof min === "number" && value < min) {
        value = min;
    }
    if (typeof max === "number" && value > max) {
        value = max;
    }
    return value;
};

export const paramBool = (
    data: any,
    name: string,
    fallback: boolean,
): boolean => {
    const value = paramValue(data, name, fallback);
    if (typeof value === "boolean") {
        return value;
    }
    return ["1", "true", "yes", "on"].includes(String(value).toLowerCase());
};

export const clamp = (value: number, min: number, max: number): number => {
    return Math.min(max, Math.max(min, value));
};

export const stripExt = (file: string): string => {
    return file.replace(/\.[^./\\]+$/, "");
};

export const extOf = (file: string): string => {
    const match = String(file || "").match(/\.([A-Za-z0-9]+)(?:[?#].*)?$/);
    return match ? match[1].toLowerCase() : "";
};

export const isImageFile = (file: string): boolean => {
    return ["png", "jpg", "jpeg", "webp", "bmp", "gif"].includes(extOf(file));
};

export const isAudioFile = (file: string): boolean => {
    return ["mp3", "wav", "m4a", "aac", "flac", "ogg"].includes(extOf(file));
};

export const base64UrlDecode = (text: string): Buffer => {
    return Buffer.from(text.replace(/-/g, "+").replace(/_/g, "/"), "base64");
};

export const pickFirst = <T>(list: T[] | undefined | null): T | undefined => {
    return list && list.length ? list[0] : undefined;
};

export const compactObject = <T extends Record<string, any>>(value: T): T => {
    const result: any = {};
    for (const key of Object.keys(value)) {
        if (
            value[key] !== undefined &&
            value[key] !== null &&
            value[key] !== ""
        ) {
            result[key] = value[key];
        }
    }
    return result as T;
};

export const aspectRatioSize = (
    ratio: string,
    longEdge: number,
): { width: number; height: number } => {
    const [w, h] = String(ratio || "16:9")
        .split(":")
        .map((v) => Number(v));
    if (!w || !h) {
        return { width: longEdge, height: Math.round((longEdge * 9) / 16) };
    }
    if (w >= h) {
        return { width: longEdge, height: Math.round((longEdge * h) / w) };
    }
    return { width: Math.round((longEdge * w) / h), height: longEdge };
};
