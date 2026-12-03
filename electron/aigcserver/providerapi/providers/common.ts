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
