import { t } from "../../../config/lang";
import { ApiError, downloadToTemp, httpJson, poll } from "../http";
import type {
    ApiCallContext,
    ApiConfig,
    ApiParamDef,
    ApiProviderDefinition,
    ApiVoiceOption,
} from "../types";
import { paramBool, paramString, truncate } from "../util";
import {
    ensureUrl,
    pickImageInput,
    requireSecret,
    splitTextRecords,
    voiceOptions,
} from "./common";

const TTS_URL = "/api/v1/services/aigc/multimodal-generation/generation";
const CLONE_URL = "/api/v1/services/audio/tts/customization";
const VIDEO_URL = "/api/v1/services/aigc/video-generation/video-synthesis";
const IMAGE_URL = "/api/v1/services/aigc/text2image/image-synthesis";
const DEFAULT_TTS_MODEL = "qwen3-tts-flash";
const DEFAULT_VIDEO_MODEL = "wan2.5-t2v-preview";
const DEFAULT_IMAGE_MODEL = "wanx2.1-t2i-turbo";

const REGION_IDS = new Set([
    "cn-beijing",
    "ap-southeast-1",
    "ap-northeast-1",
    "eu-central-1",
    "us-east-1",
    "cn-hongkong",
]);

/** 共享域名只在北京、新加坡、香港提供；其余地域必须使用空间专属域名。 */
const SHARED_HOSTS: Record<string, string> = {
    "cn-beijing": "https://dashscope.aliyuncs.com",
    "ap-southeast-1": "https://dashscope-intl.aliyuncs.com",
    "cn-hongkong": "https://cn-hongkong.dashscope.aliyuncs.com",
};

const regionId = (config: ApiConfig): string => {
    const value = String(config.region || "").trim();
    return REGION_IDS.has(value) ? value : "cn-beijing";
};

const workspaceId = (config: ApiConfig): string => {
    const value = String(config.workspaceId || "").trim();
    return /^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/.test(value) ? value : "";
};

const baseUrl = (config: ApiConfig): string => {
    const custom = String(config.baseUrl || "").trim();
    if (/^https?:\/\//i.test(custom)) {
        return custom
            .replace(/\/+$/, "")
            .replace(/\/(?:api|compatible-mode)\/v1$/i, "");
    }
    const region = regionId(config);
    const workspace = workspaceId(config);
    if (workspace) {
        return `https://${workspace}.${region}.maas.aliyuncs.com`;
    }
    const shared = SHARED_HOSTS[region];
    if (!shared) {
        throw new ApiError("config", {
            message: t("apiError.workspaceRequired"),
        });
    }
    return shared;
};

const headers = (ctx: ApiCallContext): Record<string, string> => ({
    Authorization: `Bearer ${requireSecret(ctx, "apiKey")}`,
    "Content-Type": "application/json",
});

const builtinVoices = (): ApiVoiceOption[] => [
    { value: "Cherry", label: t("apiVoice.aliyun.cherry") },
    { value: "Serena", label: t("apiVoice.aliyun.serena") },
    { value: "Ethan", label: t("apiVoice.aliyun.ethan") },
    { value: "Chelsie", label: t("apiVoice.aliyun.chelsie") },
    { value: "Nofish", label: t("apiVoice.aliyun.nofish") },
    { value: "Jada", label: t("apiVoice.aliyun.jada") },
    { value: "Dylan", label: t("apiVoice.aliyun.dylan") },
    { value: "Sunny", label: t("apiVoice.aliyun.sunny") },
];

const ttsParams = (config: ApiConfig): ApiParamDef[] => [
    {
        name: "speaker",
        titleKey: "apiParam.voice",
        type: "select",
        options: voiceOptions(
            { ...config, defaultVoice: config.defaultVoice || "Cherry" },
            builtinVoices(),
        ),
        filterable: true,
        allowCreate: true,
    },
    {
        name: "model",
        titleKey: "apiParam.model",
        type: "input",
        defaultValue: config.ttsModel || DEFAULT_TTS_MODEL,
    },
];

const audioFrom = async (ctx: ApiCallContext, audio: any): Promise<string> => {
    if (!audio) {
        throw new ApiError("vendor", {
            message: t("apiError.emptyResult", { label: "audio" }),
        });
    }
    if (audio.data) {
        return await ctx.media.writeBase64(String(audio.data), "wav");
    }
    if (audio.url) {
        return await downloadToTemp(String(audio.url), "wav", {
            signal: ctx.signal,
            maxBytes: 200 * 1024 * 1024,
        });
    }
    throw new ApiError("vendor", {
        message: t("apiError.emptyResult", { label: "audio" }),
    });
};

const synthesize = async (
    ctx: ApiCallContext,
    text: string,
    data: any,
    voiceId?: string,
): Promise<string> => {
    if (!String(text || "").trim()) {
        throw new ApiError("config", {
            message: t("apiError.textRequired"),
        });
    }
    const voice = voiceId || paramString(data, "speaker", "");
    if (!voice) {
        throw new ApiError("config", {
            message: t("apiError.voiceRequired"),
        });
    }
    const res = await httpJson({
        method: "POST",
        url: baseUrl(ctx.config) + TTS_URL,
        headers: headers(ctx),
        data: {
            model: paramString(
                data,
                "model",
                ctx.config.ttsModel || DEFAULT_TTS_MODEL,
            ),
            input: {
                text,
                voice,
                language_type: "Chinese",
            },
        },
        signal: ctx.signal,
        timeout: 180_000,
    });
    return await audioFrom(ctx, res?.output?.audio);
};

const cloneVoice = async (
    ctx: ApiCallContext,
    promptAudio: string,
): Promise<string> => {
    const hash = await ctx.media.sha256File(promptAudio);
    const cached = await ctx.assets.get(
        ctx.serverId,
        "aliyunBailian",
        "voice",
        hash,
    );
    if (cached) {
        return cached;
    }
    const audio = await ctx.media.prepareAudio(promptAudio, {
        minSeconds: 10,
        maxSeconds: 120,
        maxBytes: 10 * 1024 * 1024,
    });
    const dataUri = await ctx.media.fileToDataUri(audio, "audio/mpeg");
    const res = await httpJson({
        method: "POST",
        url: baseUrl(ctx.config) + CLONE_URL,
        headers: headers(ctx),
        data: {
            model: "qwen-voice-enrollment",
            input: {
                action: "create",
                target_model: ctx.config.ttsModel || DEFAULT_TTS_MODEL,
                preferred_name: "aigc" + hash.slice(0, 8),
                audio: { data: dataUri },
            },
        },
        signal: ctx.signal,
        timeout: 300_000,
    });
    const voice = res?.output?.voice;
    if (!voice) {
        throw new ApiError("vendor", {
            detail: truncate(JSON.stringify(res)),
        });
    }
    await ctx.assets.set(
        ctx.serverId,
        "aliyunBailian",
        "voice",
        hash,
        String(voice),
    );
    return String(voice);
};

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
        defaultValue: "1280*720",
        options: [
            { value: "1280*720", labelKey: "apiOption.res720" },
            { value: "1920*1080", labelKey: "apiOption.res1080" },
            { value: "720*1280", labelKey: "apiOption.res720Portrait" },
        ],
    },
    {
        name: "duration",
        titleKey: "apiParam.duration",
        type: "select",
        defaultValue: "5",
        options: [
            { value: "5", labelKey: "apiOption.seconds5" },
            { value: "10", labelKey: "apiOption.seconds10" },
        ],
    },
    {
        name: "promptExtend",
        titleKey: "apiParam.promptExtend",
        type: "switch",
        defaultValue: true,
    },
    {
        name: "watermark",
        titleKey: "apiParam.watermark",
        type: "switch",
        defaultValue: false,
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

const createVideo = async (ctx: ApiCallContext, data: any): Promise<string> => {
    const prompt = String(data?.prompt || "").trim();
    if (!prompt) {
        throw new ApiError("config", {
            message: t("apiError.promptRequired"),
        });
    }
    const parameters: any = {
        size: paramString(data, "size", "1280*720"),
        duration: Number(paramString(data, "duration", "5")),
        prompt_extend: paramBool(data, "promptExtend", true),
        watermark: paramBool(data, "watermark", false),
    };
    const seed = Number(data?.param?.seed);
    if (Number.isFinite(seed) && seed >= 0) {
        parameters.seed = seed;
    }
    const res = await httpJson({
        method: "POST",
        url: baseUrl(ctx.config) + VIDEO_URL,
        headers: {
            ...headers(ctx),
            "X-DashScope-Async": "enable",
        },
        data: {
            model: paramString(
                data,
                "model",
                ctx.config.videoModel || DEFAULT_VIDEO_MODEL,
            ),
            input: { prompt },
            parameters,
        },
        signal: ctx.signal,
        timeout: 180_000,
    });
    const taskId = res?.output?.task_id;
    if (!taskId) {
        throw new ApiError("vendor", {
            detail: truncate(JSON.stringify(res)),
        });
    }
    return String(taskId);
};

const waitTask = async (
    ctx: ApiCallContext,
    taskId: string,
    kind: "video" | "image",
): Promise<string> => {
    const url = await poll(
        async () => {
            const res = await httpJson({
                method: "GET",
                url:
                    baseUrl(ctx.config) +
                    "/api/v1/tasks/" +
                    encodeURIComponent(taskId),
                headers: headers(ctx),
                signal: ctx.signal,
                timeout: 60_000,
            });
            const status = String(res?.output?.task_status || "").toUpperCase();
            if (status === "FAILED" || status === "CANCELED") {
                throw new ApiError("vendor", {
                    detail:
                        res?.output?.message || truncate(JSON.stringify(res)),
                });
            }
            if (status !== "SUCCEEDED") {
                return null;
            }
            if (kind === "image") {
                const results = Array.isArray(res?.output?.results)
                    ? res.output.results
                    : [];
                return results[0]?.url || null;
            }
            return res?.output?.video_url || null;
        },
        {
            interval: 5000,
            timeout: 30 * 60_000,
            signal: ctx.signal,
        },
    );
    return await downloadToTemp(
        ensureUrl(url, kind),
        kind === "video" ? "mp4" : "png",
        {
            signal: ctx.signal,
            maxBytes:
                kind === "video"
                    ? 1024 * 1024 * 1024
                    : 200 * 1024 * 1024,
        },
    );
};

const waitVideo = async (
    ctx: ApiCallContext,
    taskId: string,
): Promise<string> => {
    return await waitTask(ctx, taskId, "video");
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
        defaultValue: "1024*1024",
        options: [
            { value: "1024*1024", labelKey: "apiOption.sizeSmallSquare" },
            { value: "1280*720", labelKey: "apiOption.size16x9" },
            { value: "720*1280", labelKey: "apiOption.size9x16" },
        ],
    },
    {
        name: "negativePrompt",
        titleKey: "apiParam.negativePrompt",
        type: "input",
        placeholder: t("apiParam.negativePromptPlaceholder"),
    },
    {
        name: "promptExtend",
        titleKey: "apiParam.promptExtend",
        type: "switch",
        defaultValue: true,
    },
    {
        name: "watermark",
        titleKey: "apiParam.watermark",
        type: "switch",
        defaultValue: false,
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

const createImage = async (
    ctx: ApiCallContext,
    data: any,
): Promise<string> => {
    const prompt = String(data?.prompt || "").trim();
    if (!prompt) {
        throw new ApiError("config", {
            message: t("apiError.promptRequired"),
        });
    }
    const parameters: any = {
        size: paramString(data, "size", "1024*1024"),
        n: 1,
        prompt_extend: paramBool(data, "promptExtend", true),
        watermark: paramBool(data, "watermark", false),
    };
    const negativePrompt = paramString(data, "negativePrompt", "").trim();
    if (negativePrompt) {
        parameters.negative_prompt = negativePrompt;
    }
    const seed = Number(data?.param?.seed);
    if (Number.isFinite(seed) && seed >= 0) {
        parameters.seed = Math.round(seed);
    }
    const res = await httpJson({
        method: "POST",
        url: baseUrl(ctx.config) + IMAGE_URL,
        headers: {
            ...headers(ctx),
            "X-DashScope-Async": "enable",
        },
        data: {
            model: paramString(
                data,
                "model",
                ctx.config.imageModel || DEFAULT_IMAGE_MODEL,
            ),
            input: { prompt },
            parameters,
        },
        signal: ctx.signal,
        timeout: 180_000,
    });
    const taskId = res?.output?.task_id;
    if (!taskId) {
        throw new ApiError("vendor", {
            detail: truncate(JSON.stringify(res)),
        });
    }
    return String(taskId);
};

const asrParams = (config: ApiConfig): ApiParamDef[] => [
    {
        name: "model",
        titleKey: "apiParam.model",
        type: "input",
        defaultValue: config.asrModel || "qwen3-asr-flash",
    },
    {
        name: "language",
        titleKey: "apiParam.language",
        type: "input",
        placeholder: t("apiParam.languagePlaceholder"),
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
    // qwen3-asr-flash：Base64 ≤10MB、音频 ≤5 分钟，且不返回时间戳。
    const file = await ctx.media.prepareAudio(audio, {
        maxSeconds: 300,
        maxBytes: 7 * 1024 * 1024,
    });
    const language = paramString(data, "language", "").trim();
    const asrOptions: any = { enable_itn: true };
    if (language && language !== "auto") {
        asrOptions.language = language;
    }
    const res = await httpJson({
        method: "POST",
        url: baseUrl(ctx.config) + "/compatible-mode/v1/chat/completions",
        headers: headers(ctx),
        data: {
            model: paramString(
                data,
                "model",
                ctx.config.asrModel || "qwen3-asr-flash",
            ),
            messages: [
                {
                    role: "user",
                    content: [
                        {
                            type: "input_audio",
                            input_audio: {
                                data: ctx.media.fileToDataUri(
                                    file,
                                    "audio/mpeg",
                                ),
                            },
                        },
                    ],
                },
            ],
            stream: false,
            asr_options: asrOptions,
        },
        signal: ctx.signal,
        timeout: 600_000,
    });
    const content = res?.choices?.[0]?.message?.content;
    let text = "";
    if (typeof content === "string") {
        text = content;
    } else if (Array.isArray(content)) {
        text = content
            .map((item: any) =>
                typeof item === "string" ? item : item?.text || "",
            )
            .join("");
    }
    text = text.trim();
    if (!text) {
        throw new ApiError("vendor", {
            detail: truncate(JSON.stringify(res)),
        });
    }
    const duration = await ctx.media.probeDuration(file);
    const records = splitTextRecords(text, Math.round(duration * 1000));
    return { records };
};

const aliyunBailian: ApiProviderDefinition = {
    id: "aliyunBailian",
    titleKey: "apiProvider.aliyunBailian.title",
    descriptionKey: "apiProvider.aliyunBailian.desc",
    group: "cn",
    docsUrl: "https://help.aliyun.com/zh/model-studio/",
    accent: "#FF6A00",
    fields: [
        {
            name: "apiKey",
            titleKey: "apiField.apiKey",
            type: "password",
            secret: true,
            required: true,
            placeholderKey: "apiField.apiKeyPlaceholder",
            helpKey: "apiProvider.aliyunBailian.keyHelp",
        },
        {
            name: "baseUrl",
            titleKey: "apiField.baseUrl",
            type: "input",
            placeholder: "https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com",
            helpKey: "apiField.baseUrlHelp",
        },
        {
            name: "region",
            titleKey: "apiField.region",
            type: "select",
            defaultValue: "cn-beijing",
            advanced: true,
            options: [
                {
                    value: "cn-beijing",
                    labelKey: "apiOption.bailianRegionBeijing",
                },
                {
                    value: "ap-southeast-1",
                    labelKey: "apiOption.bailianRegionSingapore",
                },
                {
                    value: "ap-northeast-1",
                    labelKey: "apiOption.bailianRegionTokyo",
                },
                {
                    value: "eu-central-1",
                    labelKey: "apiOption.bailianRegionFrankfurt",
                },
                {
                    value: "us-east-1",
                    labelKey: "apiOption.bailianRegionUs",
                },
                {
                    value: "cn-hongkong",
                    labelKey: "apiOption.bailianRegionHongKong",
                },
            ],
            helpKey: "apiProvider.aliyunBailian.regionHelp",
        },
        {
            name: "workspaceId",
            titleKey: "apiField.workspaceId",
            type: "input",
            advanced: true,
            helpKey: "apiProvider.aliyunBailian.workspaceHelp",
        },
        {
            name: "defaultVoice",
            titleKey: "apiField.defaultVoice",
            type: "input",
            defaultValue: "Cherry",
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
            name: "videoModel",
            titleKey: "apiField.defaultVideoModel",
            type: "input",
            defaultValue: DEFAULT_VIDEO_MODEL,
            advanced: true,
        },
        {
            name: "imageModel",
            titleKey: "apiField.defaultImageModel",
            type: "input",
            defaultValue: DEFAULT_IMAGE_MODEL,
            advanced: true,
        },
        {
            name: "asrModel",
            titleKey: "apiField.defaultAsrModel",
            type: "input",
            defaultValue: "qwen3-asr-flash",
            advanced: true,
        },
    ],
    capabilities: [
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
                            speaker: ctx.config.defaultVoice || "Cherry",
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
        {
            function: "soundClone",
            titleKey: "apiCapability.soundClone",
            params: ttsParams,
            run: async (ctx, data) => {
                const promptAudio = String(data?.promptAudio || "");
                if (!promptAudio) {
                    throw new ApiError("config", {
                        message: t("apiError.referenceAudioRequired"),
                    });
                }
                let voiceId = await cloneVoice(ctx, promptAudio);
                try {
                    return await synthesize(
                        ctx,
                        String(data?.text || ""),
                        data,
                        voiceId,
                    );
                } catch (e: any) {
                    if (e instanceof ApiError && e.kind === "vendor") {
                        const hash = await ctx.media.sha256File(promptAudio);
                        await ctx.assets.remove(
                            ctx.serverId,
                            "aliyunBailian",
                            "voice",
                            hash,
                        );
                        voiceId = await cloneVoice(ctx, promptAudio);
                        return await synthesize(
                            ctx,
                            String(data?.text || ""),
                            data,
                            voiceId,
                        );
                    }
                    throw e;
                }
            },
        },
        {
            function: "textToVideo",
            titleKey: "apiCapability.textToVideo",
            params: videoParams,
            run: async (ctx, data) => {
                const taskId = await createVideo(ctx, data);
                return await waitVideo(ctx, taskId);
            },
        },
        {
            function: "textToImage",
            titleKey: "apiCapability.textToImage",
            params: imageParams,
            run: async (ctx, data) => {
                const taskId = await createImage(ctx, data);
                return await waitTask(ctx, taskId, "image");
            },
        },
        {
            function: "asr",
            titleKey: "apiCapability.asr",
            params: asrParams,
            run: async (ctx, data) => await transcribe(ctx, data),
        },
    ],
};

export default aliyunBailian;
