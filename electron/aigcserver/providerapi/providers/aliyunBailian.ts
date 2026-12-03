import { t } from "../../../config/lang";
import { ApiError, downloadToTemp, httpJson, poll } from "../http";
import type {
    ApiCallContext,
    ApiConfig,
    ApiParamDef,
    ApiProviderDefinition,
    ApiVoiceOption,
} from "../types";
import { paramBool, paramNumber, paramString, truncate } from "../util";
import {
    ensureUrl,
    pickImageInput,
    requireSecret,
    voiceOptions,
} from "./common";

const BASE_URL = "https://dashscope.aliyuncs.com";
const TTS_URL = "/api/v1/services/aigc/multimodal-generation/generation";
const CLONE_URL = "/api/v1/services/audio/tts/customization";
const VIDEO_URL = "/api/v1/services/aigc/video-generation/video-synthesis";
const DEFAULT_TTS_MODEL = "qwen3-tts-flash";
const DEFAULT_VIDEO_MODEL = "wan2.5-t2v-preview";

const headers = (ctx: ApiCallContext): Record<string, string> => {
    const result: Record<string, string> = {
        Authorization: `Bearer ${requireSecret(ctx, "apiKey")}`,
        "Content-Type": "application/json",
    };
    if (ctx.config.workspaceId) {
        result["X-DashScope-WorkSpace"] = String(ctx.config.workspaceId);
    }
    return result;
};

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
    {
        name: "speed",
        titleKey: "apiParam.speed",
        type: "inputNumber",
        defaultValue: 1,
        min: 0.5,
        max: 2,
        step: 0.1,
    },
    {
        name: "volume",
        titleKey: "apiParam.volume",
        type: "inputNumber",
        defaultValue: 50,
        min: 0,
        max: 100,
        step: 1,
    },
    {
        name: "pitch",
        titleKey: "apiParam.pitch",
        type: "inputNumber",
        defaultValue: 1,
        min: 0.5,
        max: 2,
        step: 0.1,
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
        url: BASE_URL + TTS_URL,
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
            parameters: {
                rate: paramNumber(data, "speed", 1, 0.5, 2),
                volume: paramNumber(data, "volume", 50, 0, 100),
                pitch: paramNumber(data, "pitch", 1, 0.5, 2),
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
        url: BASE_URL + CLONE_URL,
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
        url: BASE_URL + VIDEO_URL,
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

const waitVideo = async (
    ctx: ApiCallContext,
    taskId: string,
): Promise<string> => {
    const url = await poll(
        async () => {
            const res = await httpJson({
                method: "GET",
                url: BASE_URL + "/api/v1/tasks/" + encodeURIComponent(taskId),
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
            return res?.output?.video_url || null;
        },
        {
            interval: 5000,
            timeout: 30 * 60_000,
            signal: ctx.signal,
        },
    );
    return await downloadToTemp(ensureUrl(url, "video"), "mp4", {
        signal: ctx.signal,
        maxBytes: 1024 * 1024 * 1024,
    });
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
    ],
};

export default aliyunBailian;
