import fs from "node:fs";
import { t } from "../../../config/lang";
import { ApiError } from "../http";
import type {
    ApiCallContext,
    ApiConfig,
    ApiOptionDef,
    ApiVoiceOption,
} from "../types";

export const requireSecret = (ctx: ApiCallContext, name: string): string => {
    const value = (ctx.secrets[name] || "").trim();
    if (!value) {
        throw new ApiError("config", {
            message: t("apiError.missingKey", {
                field: t("apiField." + name),
            }),
        });
    }
    return value;
};

/**
 * 自定义 Base URL：留空或填了非法值时回落到厂商默认地址。
 */
export const customBaseUrl = (config: ApiConfig, fallback: string): string => {
    const value = String(config.baseUrl || "").trim();
    if (/^https?:\/\//i.test(value)) {
        return value.replace(/\/+$/, "");
    }
    return fallback;
};

export const requireConfig = (ctx: ApiCallContext, name: string): string => {
    const value = String(ctx.config[name] ?? "").trim();
    if (!value) {
        throw new ApiError("config", {
            message: t("apiError.missingConfig", {
                field: t("apiField." + name),
            }),
        });
    }
    return value;
};

export const readBase64 = (file: string): string => {
    if (!file || !fs.existsSync(file)) {
        throw new ApiError("config", {
            message: t("apiError.fileMissing"),
            detail: file,
        });
    }
    return fs.readFileSync(file).toString("base64");
};

export const voiceOptions = (
    config: ApiConfig,
    fallback: ApiVoiceOption[],
): ApiOptionDef[] => {
    const list: ApiOptionDef[] = [];
    const seen = new Set<string>();
    const add = (value: string, label: string) => {
        if (!value || seen.has(value)) {
            return;
        }
        seen.add(value);
        list.push({ value, label });
    };
    const saved = Array.isArray(config.voices) ? config.voices : [];
    for (const voice of saved) {
        if (typeof voice === "string") {
            add(voice, voice);
        } else if (voice && voice.value) {
            add(String(voice.value), String(voice.label || voice.value));
        }
    }
    for (const voice of fallback) {
        add(String(voice.value), voice.label);
    }
    const preferred = config.defaultVoice || config.voice;
    if (preferred && !seen.has(String(preferred))) {
        list.unshift({ value: String(preferred), label: String(preferred) });
    }
    return list;
};

export const structuralTest = (_ctx: ApiCallContext): any => {
    return {
        ok: true,
        verified: false,
        message: t("apiProvider.testStructural"),
    };
};

export const pickImageInput = async (
    ctx: ApiCallContext,
    images: any,
): Promise<string | null> => {
    const list = Array.isArray(images) ? images : images ? [images] : [];
    const first = list.find((item) => typeof item === "string" && item);
    if (!first) {
        return null;
    }
    return await ctx.media.firstFrame(first);
};

export const ratioSize = (ratio: string): { width: number; height: number } => {
    const table: Record<string, { width: number; height: number }> = {
        "16:9": { width: 1280, height: 720 },
        "9:16": { width: 720, height: 1280 },
        "1:1": { width: 1024, height: 1024 },
        "4:3": { width: 1024, height: 768 },
        "3:4": { width: 768, height: 1024 },
        "21:9": { width: 1280, height: 548 },
    };
    return table[ratio] || table["16:9"];
};

export const ensureUrl = (url: string | undefined | null, label: string) => {
    if (!url) {
        throw new ApiError("vendor", {
            message: t("apiError.emptyResult", { label }),
        });
    }
    return url;
};

/**
 * 厂商只返回整段文本、没有时间戳时，按标点断句并按字数比例分配时长，
 * 让字幕编辑器至少能得到可调整的分段。
 */
export const splitTextRecords = (
    text: string,
    durationMs: number,
): { start: number; end: number; text: string }[] => {
    const content = String(text || "").trim();
    if (!content) {
        return [];
    }
    const sentences =
        content.match(/[^。！？!?；;\n]+[。！？!?；;]?/g)?.map((item) => item.trim()).filter(Boolean) || [
            content,
        ];
    const total = Math.max(durationMs > 0 ? durationMs : 1000 * sentences.length, 100);
    const weights = sentences.map(
        (item) => Math.max(item.replace(/\s/g, "").length, 1),
    );
    const weightSum = weights.reduce((sum, value) => sum + value, 0);
    const records = [];
    let cursor = 0;
    for (let i = 0; i < sentences.length; i++) {
        const end =
            i === sentences.length - 1
                ? total
                : Math.round((total * weights.slice(0, i + 1).reduce((a, b) => a + b, 0)) / weightSum);
        records.push({
            start: cursor,
            end: Math.max(end, cursor + 1),
            text: sentences[i],
        });
        cursor = end;
    }
    return records;
};
