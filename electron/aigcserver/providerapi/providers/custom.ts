import { t } from "../../../config/lang";
import {
    ApiError,
    appendFile,
    createForm,
    downloadToTemp,
    formHeaders,
    httpJson,
    httpRequest,
} from "../http";
import type {
    ApiCallContext,
    ApiConfig,
    ApiParamDef,
    ApiProviderDefinition,
} from "../types";
import { extOf, paramNumber, paramString, truncate } from "../util";
import { pickImageInput, requireSecret, splitTextRecords } from "./common";

/**
 * 自定义 API（OpenAI 兼容）。
 *
 * 面向 One API / New API / 硅基流动等兼容 OpenAI 协议的网关：
 * 用户自己填 Base URL、API Key 和模型名，软件按标准端点调用。
 * 支持文生图 /images/generations、图生图 /images/edits、
 * 语音合成 /audio/speech、语音识别 /audio/transcriptions。
 */

const DEFAULT_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_IMAGE_MODEL = "gpt-image-1";
const DEFAULT_TTS_MODEL = "gpt-4o-mini-tts";
const DEFAULT_ASR_MODEL = "whisper-1";
const DEFAULT_VOICE = "alloy";

const IMAGE_EXT_RE = /^(png|jpe?g|webp|gif|bmp)$/i;

const apiBase = (config: ApiConfig): string => {
    const value = String(config.baseUrl || "")
        .trim()
        .replace(/\/+$/, "");
    if (!/^https?:\/\//i.test(value)) {
        throw new ApiError("config", {
            message: t("apiError.baseUrlInvalid"),
        });
    }
    return value;
};

const authHeaders = (ctx: ApiCallContext): Record<string, string> => ({
    Authorization: `Bearer ${requireSecret(ctx, "apiKey")}`,
});

const normalizeImageExt = (value: string, fallback = "png"): string => {
    const ext = extOf(value).toLowerCase();
    if (!ext) {
        return fallback;
    }
    if (ext === "jpeg") {
        return "jpg";
    }
    return IMAGE_EXT_RE.test(ext) ? ext : fallback;
};

const writeImageBase64 = async (
    ctx: ApiCallContext,
    raw: string,
): Promise<string> => {
    const match = String(raw).match(
        /^data:image\/([a-zA-Z0-9.+-]+);base64,([\s\S]+)$/,
    );
    if (match) {
        const ext = normalizeImageExt(match[1]);
        return await ctx.media.writeBase64(match[2], ext);
    }
    return await ctx.media.writeBase64(String(raw), "png");
};

const firstImageItem = (res: any): any => {
    if (!res) {
        return null;
    }
    if (Array.isArray(res?.data) && res.data.length) {
        return res.data[0];
    }
    if (Array.isArray(res?.images) && res.images.length) {
        return res.images[0];
    }
    if (Array.isArray(res) && res.length) {
        return res[0];
    }
    return res;
};

export const saveImageResult = async (
    ctx: ApiCallContext,
    res: any,
): Promise<string> => {
    const item = firstImageItem(res);
    if (!item) {
        throw new ApiError("vendor", {
            detail: truncate(JSON.stringify(res)),
        });
    }
    if (typeof item === "string") {
        if (/^https?:\/\//i.test(item)) {
            return await downloadToTemp(item, normalizeImageExt(item), {
                signal: ctx.signal,
                maxBytes: 100 * 1024 * 1024,
            });
        }
        return await writeImageBase64(ctx, item);
    }
    const base64 =
        item.b64_json || item.base64 || item.image_base64 || item.image;
    if (typeof base64 === "string" && base64) {
        return await writeImageBase64(ctx, base64);
    }
    const url = item.url || item.image_url || res?.url || res?.image_url;
    if (typeof url === "string" && url) {
        return await downloadToTemp(url, normalizeImageExt(url), {
            signal: ctx.signal,
            maxBytes: 100 * 1024 * 1024,
        });
    }
    throw new ApiError("vendor", {
        detail: truncate(JSON.stringify(res)),
    });
};

const imageParams = (config: ApiConfig): ApiParamDef[] => [
    {
        name: "prompt",
        titleKey: "apiParam.prompt",
        type: "textarea",
        placeholder: t("apiParam.imagePromptPlaceholder"),
        required: true,
    },
    {
        name: "model",
        titleKey: "apiParam.model",
        type: "input",
        defaultValue: config.imageModel || DEFAULT_IMAGE_MODEL,
    },
    {
        name: "size",
        titleKey: "apiParam.size",
        type: "select",
        defaultValue: "1024x1024",
        filterable: true,
        allowCreate: true,
        options: [
            { value: "1024x1024", labelKey: "apiOption.size1kSquare" },
            { value: "1536x1024", labelKey: "apiOption.sizeLandscape" },
            { value: "1024x1536", labelKey: "apiOption.sizePortrait" },
            { value: "512x512", labelKey: "apiOption.sizeSmallSquare" },
            { value: "auto", labelKey: "apiOption.sizeAuto" },
        ],
    },
];

const generate = async (ctx: ApiCallContext, data: any): Promise<string> => {
    const prompt = String(data?.prompt || "").trim();
    if (!prompt) {
        throw new ApiError("config", {
            message: t("apiError.promptRequired"),
        });
    }
    const payload: Record<string, any> = {
        model: paramString(
            data,
            "model",
            ctx.config.imageModel || DEFAULT_IMAGE_MODEL,
        ),
        prompt,
    };
    const size = paramString(data, "size", "").trim();
    if (size) {
        payload.size = size;
    }
    const res = await httpJson({
        method: "POST",
        url: apiBase(ctx.config) + "/images/generations",
        headers: {
            ...authHeaders(ctx),
            "Content-Type": "application/json",
        },
        data: payload,
        signal: ctx.signal,
        timeout: 600_000,
    });
    return await saveImageResult(ctx, res);
};

const edit = async (
    ctx: ApiCallContext,
    data: any,
    image: string,
): Promise<string> => {
    const prompt = String(data?.prompt || "").trim();
    if (!prompt) {
        throw new ApiError("config", {
            message: t("apiError.promptRequired"),
        });
    }
    const form = await createForm();
    form.append(
        "model",
        paramString(
            data,
            "model",
            ctx.config.imageModel || DEFAULT_IMAGE_MODEL,
        ),
    );
    form.append("prompt", prompt);
    const size = paramString(data, "size", "").trim();
    if (size) {
        form.append("size", size);
    }
    appendFile(form, "image", image, {
        contentType: ctx.media.imageMime(image),
    });
    const res = await httpJson({
        method: "POST",
        url: apiBase(ctx.config) + "/images/edits",
        headers: {
            ...authHeaders(ctx),
            ...formHeaders(form),
        },
        data: form,
        signal: ctx.signal,
        timeout: 600_000,
    });
    return await saveImageResult(ctx, res);
};

const ttsParams = (config: ApiConfig): ApiParamDef[] => [
    {
        name: "speaker",
        titleKey: "apiParam.voice",
        type: "input",
        defaultValue: config.defaultVoice || DEFAULT_VOICE,
        placeholder: t("apiParam.voicePlaceholder"),
    },
    {
        name: "model",
        titleKey: "apiParam.model",
        type: "input",
        defaultValue: config.ttsModel || DEFAULT_TTS_MODEL,
    },
    {
        name: "speed",
        titleKey: "apiParam.speed",
        type: "inputNumber",
        defaultValue: 1,
        min: 0.25,
        max: 4,
        step: 0.05,
    },
];

const synthesize = async (ctx: ApiCallContext, data: any): Promise<string> => {
    const text = String(data?.text || "").trim();
    if (!text) {
        throw new ApiError("config", {
            message: t("apiError.textRequired"),
        });
    }
    const voice = paramString(
        data,
        "speaker",
        ctx.config.defaultVoice || DEFAULT_VOICE,
    ).trim();
    if (!voice) {
        throw new ApiError("config", {
            message: t("apiError.voiceRequired"),
        });
    }
    const payload: Record<string, any> = {
        model: paramString(
            data,
            "model",
            ctx.config.ttsModel || DEFAULT_TTS_MODEL,
        ),
        input: text,
        voice,
        response_format: "mp3",
    };
    const speed = paramNumber(data, "speed", 1, 0.25, 4);
    if (speed !== 1) {
        payload.speed = speed;
    }
    const raw = await httpRequest<any>({
        method: "POST",
        url: apiBase(ctx.config) + "/audio/speech",
        headers: {
            ...authHeaders(ctx),
            "Content-Type": "application/json",
            Accept: "audio/mpeg",
        },
        data: payload,
        responseType: "arraybuffer",
        timeout: 300_000,
        signal: ctx.signal,
    });
    const buffer = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
    if (!buffer.length) {
        throw new ApiError("vendor", {
            message: t("apiError.emptyResult", { label: "audio" }),
        });
    }
    // 少数兼容网关返回 JSON（base64 或 URL）而不是音频字节
    const head = buffer.slice(0, 64).toString("utf8").trim();
    if (head.startsWith("{")) {
        let body: any = null;
        try {
            body = JSON.parse(buffer.toString("utf8"));
        } catch (e) {
            body = null;
        }
        const url = body?.data?.url || body?.url || body?.data?.audio_url || "";
        if (typeof url === "string" && url) {
            return await downloadToTemp(url, "mp3", {
                signal: ctx.signal,
                maxBytes: 100 * 1024 * 1024,
            });
        }
        const base64 =
            body?.data?.audio ||
            body?.audio ||
            body?.data?.b64_json ||
            body?.data?.[0]?.audio ||
            (typeof body?.data === "string" ? body.data : "") ||
            "";
        if (typeof base64 === "string" && base64) {
            return await ctx.media.writeBase64(base64, "mp3");
        }
        throw new ApiError("vendor", {
            detail: truncate(buffer.toString("utf8")),
        });
    }
    return await ctx.media.writeBuffer(buffer, "mp3");
};

const asrParams = (config: ApiConfig): ApiParamDef[] => [
    {
        name: "model",
        titleKey: "apiParam.model",
        type: "input",
        defaultValue: config.asrModel || DEFAULT_ASR_MODEL,
    },
    {
        name: "language",
        titleKey: "apiParam.language",
        type: "input",
        placeholder: t("apiParam.languagePlaceholder"),
    },
    {
        name: "prompt",
        titleKey: "apiParam.promptOptional",
        type: "textarea",
        placeholder: t("apiParam.asrPromptPlaceholder"),
    },
];

const transcribe = async (
    ctx: ApiCallContext,
    data: any,
): Promise<{ records: any[] }> => {
    const audio = String(data?.audio || "");
    if (!audio) {
        throw new ApiError("config", {
            message: t("apiError.audioRequired"),
        });
    }
    const file = await ctx.media.prepareAudio(audio, {
        maxBytes: 25 * 1024 * 1024,
    });
    const buildForm = async (verbose: boolean) => {
        const form = await createForm();
        appendFile(form, "file", file, {
            filename: ctx.media.baseName(file) + ".mp3",
            contentType: "audio/mpeg",
        });
        form.append(
            "model",
            paramString(
                data,
                "model",
                ctx.config.asrModel || DEFAULT_ASR_MODEL,
            ),
        );
        if (verbose) {
            // 标准 whisper 接口：要分段时间戳，字幕编辑器可直接使用
            form.append("response_format", "verbose_json");
            form.append("timestamp_granularities[]", "segment");
        } else {
            form.append("response_format", "json");
        }
        const language = paramString(data, "language", "").trim();
        if (language) {
            form.append("language", language);
        }
        const prompt = String(data?.prompt || "").trim();
        if (prompt) {
            form.append("prompt", prompt);
        }
        return form;
    };
    const request = async (verbose: boolean): Promise<any> => {
        const form = await buildForm(verbose);
        return await httpJson({
            method: "POST",
            url: apiBase(ctx.config) + "/audio/transcriptions",
            headers: {
                ...authHeaders(ctx),
                ...formHeaders(form),
            },
            data: form,
            signal: ctx.signal,
            timeout: 600_000,
        });
    };
    let res: any;
    try {
        res = await request(true);
    } catch (e) {
        // gpt-4o-transcribe 等模型不支持 verbose_json / 时间戳，降级重试一次
        if (
            e instanceof ApiError &&
            (e.status === 400 || e.status === 415 || e.status === 422)
        ) {
            res = await request(false);
        } else {
            throw e;
        }
    }
    const segments =
        (Array.isArray(res?.segments) && res.segments) ||
        (Array.isArray(res?.data?.segments) && res.data.segments) ||
        [];
    let records = segments
        .map((item: any) => ({
            start: Math.round(Number(item?.start || 0) * 1000),
            end: Math.round(Number(item?.end || 0) * 1000),
            text: String(item?.text || "").trim(),
        }))
        .filter((item: any) => item.text);
    const text =
        typeof res === "string"
            ? res
            : String(
                  res?.text ||
                      res?.transcription ||
                      res?.data?.text ||
                      res?.data?.transcription ||
                      "",
              );
    if (!records.length && text) {
        const duration = await ctx.media.probeDuration(audio);
        records = splitTextRecords(text, Math.round(duration * 1000));
    }
    if (!records.length) {
        throw new ApiError("vendor", {
            message: t("apiError.soundAsrResultEmpty"),
        });
    }
    return { records };
};

const custom: ApiProviderDefinition = {
    id: "custom",
    titleKey: "apiProvider.custom.title",
    descriptionKey: "apiProvider.custom.desc",
    group: "custom",
    docsUrl: "https://platform.openai.com/docs/api-reference",
    accent: "#6366F1",
    fields: [
        {
            name: "apiKey",
            titleKey: "apiField.apiKey",
            type: "password",
            secret: true,
            required: true,
            placeholderKey: "apiField.apiKeyPlaceholder",
        },
        {
            name: "baseUrl",
            titleKey: "apiField.baseUrl",
            type: "input",
            required: true,
            placeholder: DEFAULT_BASE_URL,
            helpKey: "apiField.customBaseUrlHelp",
        },
        {
            name: "imageModel",
            titleKey: "apiField.defaultImageModel",
            type: "input",
            defaultValue: DEFAULT_IMAGE_MODEL,
            advanced: true,
        },
        {
            name: "ttsModel",
            titleKey: "apiField.defaultTtsModel",
            type: "input",
            defaultValue: DEFAULT_TTS_MODEL,
            advanced: true,
        },
        {
            name: "asrModel",
            titleKey: "apiField.defaultAsrModel",
            type: "input",
            defaultValue: DEFAULT_ASR_MODEL,
            advanced: true,
        },
        {
            name: "defaultVoice",
            titleKey: "apiField.defaultVoice",
            type: "input",
            defaultValue: DEFAULT_VOICE,
            advanced: true,
        },
    ],
    capabilities: [
        {
            function: "textToImage",
            titleKey: "apiCapability.textToImage",
            params: imageParams,
            run: async (ctx, data) => await generate(ctx, data),
            test: async (ctx) => {
                const startedAt = Date.now();
                try {
                    await httpJson({
                        method: "GET",
                        url: apiBase(ctx.config) + "/models",
                        headers: {
                            ...authHeaders(ctx),
                            Accept: "application/json",
                        },
                        signal: ctx.signal,
                        timeout: 30_000,
                    });
                    return {
                        ok: true,
                        verified: true,
                        message: t("apiProvider.testSuccess"),
                        latency: Date.now() - startedAt,
                    };
                } catch (e) {
                    // 部分兼容网关没有实现 /models，但生成接口可用。
                    // 只在接口不存在时降级为结构校验；鉴权/网络错误照常抛出。
                    if (
                        e instanceof ApiError &&
                        (e.status === 404 || e.status === 405)
                    ) {
                        return {
                            ok: true,
                            verified: false,
                            message: t("apiProvider.testStructural"),
                            latency: Date.now() - startedAt,
                        };
                    }
                    throw e;
                }
            },
        },
        {
            function: "imageToImage",
            titleKey: "apiCapability.imageToImage",
            params: imageParams,
            run: async (ctx, data) => {
                const input = await pickImageInput(
                    ctx,
                    data?.image || data?.images,
                );
                if (!input) {
                    throw new ApiError("config", {
                        message: t("apiError.imageRequired"),
                    });
                }
                return await edit(ctx, data, input);
            },
        },
        {
            function: "soundTts",
            titleKey: "apiCapability.soundTts",
            params: ttsParams,
            run: async (ctx, data) => await synthesize(ctx, data),
        },
        {
            function: "asr",
            titleKey: "apiCapability.asr",
            params: asrParams,
            run: async (ctx, data) => await transcribe(ctx, data),
        },
    ],
};

export default custom;
