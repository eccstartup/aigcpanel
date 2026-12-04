import { t } from "../../../config/lang";
import { ApiError, downloadToTemp, httpJson, httpRequest, poll } from "../http";
import type {
    ApiCallContext,
    ApiConfig,
    ApiParamDef,
    ApiProviderDefinition,
    ApiVoiceOption,
} from "../types";
import { paramNumber, paramString, truncate } from "../util";
import {
    customBaseUrl,
    ensureUrl,
    pickImageInput,
    requireSecret,
    voiceOptions,
} from "./common";

const BASE_URL = "https://api.siliconflow.cn/v1";
const DEFAULT_IMAGE_MODEL = "Kwai-Kolors/Kolors";
const DEFAULT_IMAGE_EDIT_MODEL = "Qwen/Qwen-Image-Edit";
const DEFAULT_VIDEO_MODEL = "Wan-AI/Wan2.2-T2V-A14B";
const DEFAULT_I2V_MODEL = "Wan-AI/Wan2.2-I2V-A14B";
const DEFAULT_TTS_MODEL = "FunAudioLLM/CosyVoice2-0.5B";

/** 兼容用户只填域名或带 /v1 的写法。 */
const apiBase = (config: ApiConfig): string => {
    let base = customBaseUrl(config, BASE_URL);
    if (!/\/v\d+$/i.test(base)) {
        base += "/v1";
    }
    return base;
};

const headers = (ctx: ApiCallContext): Record<string, string> => ({
    Authorization: `Bearer ${requireSecret(ctx, "apiKey")}`,
    "Content-Type": "application/json",
});

const builtinVoices = (): ApiVoiceOption[] => {
    const model = DEFAULT_TTS_MODEL;
    return [
        { value: `${model}:alex`, label: "Alex" },
        { value: `${model}:anna`, label: "Anna" },
        { value: `${model}:bella`, label: "Bella" },
        { value: `${model}:benjamin`, label: "Benjamin" },
        { value: `${model}:charles`, label: "Charles" },
        { value: `${model}:claire`, label: "Claire" },
        { value: `${model}:david`, label: "David" },
        { value: `${model}:diana`, label: "Diana" },
    ];
};

const sizeOptions = [
    { value: "1024x1024", labelKey: "apiOption.sizeSmallSquare" },
    { value: "1024x768", labelKey: "apiOption.sizeLandscape" },
    { value: "768x1024", labelKey: "apiOption.sizePortrait" },
    { value: "1280x720", labelKey: "apiOption.size16x9" },
    { value: "720x1280", labelKey: "apiOption.size9x16" },
];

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
        options: sizeOptions,
    },
    {
        name: "negativePrompt",
        titleKey: "apiParam.negativePrompt",
        type: "input",
        placeholder: t("apiParam.negativePromptPlaceholder"),
    },
    {
        name: "seed",
        titleKey: "apiParam.seed",
        type: "inputNumber",
        min: 0,
        max: 2147483647,
        opt: ["seed"],
    },
];

const videoParams = (config: ApiConfig): ApiParamDef[] => [
    {
        name: "prompt",
        titleKey: "apiParam.prompt",
        type: "textarea",
        placeholder: t("apiParam.promptPlaceholder"),
        required: true,
    },
    {
        name: "model",
        titleKey: "apiParam.model",
        type: "input",
        defaultValue: config.videoModel || DEFAULT_VIDEO_MODEL,
    },
    {
        name: "size",
        titleKey: "apiParam.resolution",
        type: "select",
        defaultValue: "1280x720",
        options: sizeOptions.slice(3),
    },
    {
        name: "negativePrompt",
        titleKey: "apiParam.negativePrompt",
        type: "input",
        placeholder: t("apiParam.negativePromptPlaceholder"),
    },
    {
        name: "seed",
        titleKey: "apiParam.seed",
        type: "inputNumber",
        min: 0,
        max: 2147483647,
        opt: ["seed"],
    },
];

const ttsParams = (config: ApiConfig): ApiParamDef[] => [
    {
        name: "speaker",
        titleKey: "apiParam.voice",
        type: "select",
        options: voiceOptions(
            {
                ...config,
                defaultVoice:
                    config.defaultVoice || `${DEFAULT_TTS_MODEL}:alex`,
            },
            builtinVoices(),
        ),
        filterable: true,
        allowCreate: true,
    },
    {
        name: "speed",
        titleKey: "apiParam.speed",
        type: "inputNumber",
        defaultValue: 1,
        min: 0.25,
        max: 4,
        step: 0.1,
    },
];

const firstImage = async (
    ctx: ApiCallContext,
    data: any,
): Promise<string | null> => {
    const file = await pickImageInput(ctx, data?.images || data?.image);
    if (!file) {
        return null;
    }
    return await ctx.media.fileToDataUri(file, ctx.media.imageMime(file));
};

const generateImage = async (
    ctx: ApiCallContext,
    data: any,
    image?: string | null,
): Promise<string> => {
    const prompt = String(data?.prompt || "").trim();
    if (!prompt) {
        throw new ApiError("config", {
            message: t("apiError.promptRequired"),
        });
    }
    const body: any = {
        model: paramString(
            data,
            "model",
            image
                ? ctx.config.imageEditModel || DEFAULT_IMAGE_EDIT_MODEL
                : ctx.config.imageModel || DEFAULT_IMAGE_MODEL,
        ),
        prompt,
        image_size: paramString(data, "size", "1024x1024"),
        batch_size: 1,
        num_inference_steps: 20,
        guidance_scale: 7.5,
    };
    const negativePrompt = paramString(data, "negativePrompt", "").trim();
    if (negativePrompt) {
        body.negative_prompt = negativePrompt;
    }
    const seed = Number(data?.param?.seed);
    if (Number.isFinite(seed) && seed >= 0) {
        body.seed = Math.round(seed);
    }
    if (image) {
        body.image = image;
    }
    const res = await httpJson({
        method: "POST",
        url: apiBase(ctx.config) + "/images/generations",
        headers: headers(ctx),
        data: body,
        signal: ctx.signal,
        timeout: 600_000,
    });
    const url = res?.images?.[0]?.url || res?.data?.[0]?.url;
    if (!url) {
        throw new ApiError("vendor", {
            detail: truncate(JSON.stringify(res)),
        });
    }
    return await downloadToTemp(url, "png", {
        signal: ctx.signal,
        maxBytes: 200 * 1024 * 1024,
    });
};

const submitVideo = async (
    ctx: ApiCallContext,
    data: any,
    image?: string | null,
): Promise<string> => {
    const prompt = String(data?.prompt || "").trim();
    if (!prompt) {
        throw new ApiError("config", {
            message: t("apiError.promptRequired"),
        });
    }
    const body: any = {
        model: paramString(
            data,
            "model",
            image
                ? ctx.config.i2vModel || DEFAULT_I2V_MODEL
                : ctx.config.videoModel || DEFAULT_VIDEO_MODEL,
        ),
        prompt,
        image_size: paramString(data, "size", "1280x720"),
    };
    const negativePrompt = paramString(data, "negativePrompt", "").trim();
    if (negativePrompt) {
        body.negative_prompt = negativePrompt;
    }
    const seed = Number(data?.param?.seed);
    if (Number.isFinite(seed) && seed >= 0) {
        body.seed = Math.round(seed);
    }
    if (image) {
        body.image = image;
    }
    const res = await httpJson({
        method: "POST",
        url: apiBase(ctx.config) + "/video/submit",
        headers: headers(ctx),
        data: body,
        signal: ctx.signal,
        timeout: 180_000,
    });
    const requestId = res?.requestId || res?.request_id;
    if (!requestId) {
        throw new ApiError("vendor", {
            detail: truncate(JSON.stringify(res)),
        });
    }
    return String(requestId);
};

const waitVideo = async (
    ctx: ApiCallContext,
    requestId: string,
): Promise<string> => {
    const url = await poll(
        async () => {
            const res = await httpJson({
                method: "POST",
                url: apiBase(ctx.config) + "/video/status",
                headers: headers(ctx),
                data: { requestId },
                signal: ctx.signal,
                timeout: 60_000,
            });
            const status = String(res?.status || "").toLowerCase();
            if (status === "failed") {
                throw new ApiError("vendor", {
                    detail: res?.reason || truncate(JSON.stringify(res)),
                });
            }
            if (status !== "succeed" && status !== "succeeded") {
                return null;
            }
            return res?.results?.videos?.[0]?.url || null;
        },
        { interval: 5000, timeout: 30 * 60_000, signal: ctx.signal },
    );
    return await downloadToTemp(ensureUrl(url, "video"), "mp4", {
        signal: ctx.signal,
        maxBytes: 1024 * 1024 * 1024,
    });
};

const synthesize = async (
    ctx: ApiCallContext,
    text: string,
    data: any,
): Promise<string> => {
    if (!String(text || "").trim()) {
        throw new ApiError("config", {
            message: t("apiError.textRequired"),
        });
    }
    const model = paramString(
        data,
        "model",
        ctx.config.ttsModel || DEFAULT_TTS_MODEL,
    );
    let voice = paramString(data, "speaker", "");
    if (!voice) {
        voice = ctx.config.defaultVoice || `${model}:alex`;
    }
    if (!voice.includes(":")) {
        voice = `${model}:${voice}`;
    }
    const audio = await httpRequest<Buffer>({
        method: "POST",
        url: apiBase(ctx.config) + "/audio/speech",
        headers: headers(ctx),
        data: {
            model,
            input: text,
            voice,
            response_format: "mp3",
            speed: paramNumber(data, "speed", 1, 0.25, 4),
        },
        responseType: "arraybuffer",
        signal: ctx.signal,
        timeout: 300_000,
    });
    return await ctx.media.writeBuffer(Buffer.from(audio as any), "mp3");
};

const siliconflow: ApiProviderDefinition = {
    id: "siliconflow",
    titleKey: "apiProvider.siliconflow.title",
    descriptionKey: "apiProvider.siliconflow.desc",
    group: "cn",
    docsUrl: "https://docs.siliconflow.cn/",
    accent: "#7C3AED",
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
            placeholder: BASE_URL,
            helpKey: "apiField.baseUrlHelp",
        },
        {
            name: "imageModel",
            titleKey: "apiField.defaultImageModel",
            type: "input",
            defaultValue: DEFAULT_IMAGE_MODEL,
            advanced: true,
        },
        {
            name: "imageEditModel",
            titleKey: "apiField.defaultImageEditModel",
            type: "input",
            defaultValue: DEFAULT_IMAGE_EDIT_MODEL,
            advanced: true,
        },
        {
            name: "videoModel",
            titleKey: "apiField.defaultVideoModel",
            type: "input",
            defaultValue: DEFAULT_VIDEO_MODEL,
            advanced: true,
        },
        {
            name: "i2vModel",
            titleKey: "apiField.defaultI2vModel",
            type: "input",
            defaultValue: DEFAULT_I2V_MODEL,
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
            name: "defaultVoice",
            titleKey: "apiField.defaultVoice",
            type: "input",
            defaultValue: `${DEFAULT_TTS_MODEL}:alex`,
            advanced: true,
        },
    ],
    capabilities: [
        {
            function: "textToImage",
            titleKey: "apiCapability.textToImage",
            params: imageParams,
            run: async (ctx, data) => await generateImage(ctx, data),
        },
        {
            function: "imageToImage",
            titleKey: "apiCapability.imageToImage",
            params: imageParams,
            run: async (ctx, data) => {
                const image = await firstImage(ctx, data);
                if (!image) {
                    throw new ApiError("config", {
                        message: t("apiError.imageRequired"),
                    });
                }
                return await generateImage(ctx, data, image);
            },
        },
        {
            function: "textToVideo",
            titleKey: "apiCapability.textToVideo",
            params: videoParams,
            run: async (ctx, data) => {
                const requestId = await submitVideo(ctx, data);
                return await waitVideo(ctx, requestId);
            },
        },
        {
            function: "imageToVideo",
            titleKey: "apiCapability.imageToVideo",
            params: videoParams,
            run: async (ctx, data) => {
                const image = await firstImage(ctx, data);
                if (!image) {
                    throw new ApiError("config", {
                        message: t("apiError.imageRequired"),
                    });
                }
                const requestId = await submitVideo(ctx, data, image);
                return await waitVideo(ctx, requestId);
            },
        },
        {
            function: "soundTts",
            titleKey: "apiCapability.soundTts",
            params: ttsParams,
            run: async (ctx, data) => {
                return await synthesize(ctx, String(data?.text || ""), data);
            },
            test: async (ctx) => {
                const startedAt = Date.now();
                const sampleUrl = await synthesize(
                    ctx,
                    t("apiProvider.testText"),
                    {
                        param: {
                            speaker:
                                ctx.config.defaultVoice ||
                                `${DEFAULT_TTS_MODEL}:alex`,
                        },
                    },
                );
                return {
                    ok: true,
                    verified: true,
                    message: t("apiProvider.testSuccess"),
                    latency: Date.now() - startedAt,
                    sampleUrl,
                };
            },
        },
    ],
};

export default siliconflow;
