import { t } from "../../../config/lang";
import {
    ApiError,
    appendFile,
    createForm,
    downloadToTemp,
    formHeaders,
    httpJson,
    poll,
} from "../http";
import type {
    ApiCallContext,
    ApiConfig,
    ApiParamDef,
    ApiProviderDefinition,
    ApiVoiceOption,
} from "../types";
import { paramNumber, paramString, truncate } from "../util";
import { pickImageInput, requireSecret, voiceOptions } from "./common";

const BASE_CN = "https://api.minimaxi.com";
const BASE_GLOBAL = "https://api.minimax.io";
const DEFAULT_MODEL = "MiniMax-Hailuo-2.3";
const DEFAULT_TTS_MODEL = "speech-2.6-hd";

const baseUrl = (config: ApiConfig): string => {
    const custom = String(config.baseUrl || "").trim();
    if (/^https?:\/\//i.test(custom)) {
        return custom.replace(/\/+$/, "");
    }
    if (config.region === "global" || custom === "global") {
        return BASE_GLOBAL;
    }
    return BASE_CN;
};

const groupQuery = (config: ApiConfig): string => {
    const groupId = String(config.groupId || "").trim();
    return groupId ? `?GroupId=${encodeURIComponent(groupId)}` : "";
};

const checkBaseResp = (res: any, label: string = "") => {
    const code = res?.base_resp?.status_code;
    if (code !== undefined && Number(code) !== 0) {
        throw new ApiError("vendor", {
            vendorCode: code,
            detail: res?.base_resp?.status_msg || label,
        });
    }
};

const header = (ctx: ApiCallContext) => {
    return {
        Authorization: `Bearer ${requireSecret(ctx, "apiKey")}`,
        "Content-Type": "application/json",
    };
};

const builtinVoices = (): ApiVoiceOption[] => [
    { value: "male-qn-qingse", label: t("apiVoice.minimax.qingse") },
    { value: "female-shaonv", label: t("apiVoice.minimax.shaonv") },
    { value: "female-yujie", label: t("apiVoice.minimax.yujie") },
    { value: "male-qn-badao", label: t("apiVoice.minimax.badao") },
    { value: "female-chengshu", label: t("apiVoice.minimax.chengshu") },
    { value: "male-qn-daxuesheng", label: t("apiVoice.minimax.daxuesheng") },
    { value: "female-tianmei", label: t("apiVoice.minimax.tianmei") },
];

const ttsParams = (config: ApiConfig): ApiParamDef[] => [
    {
        name: "speaker",
        titleKey: "apiParam.voice",
        type: "select",
        options: voiceOptions(
            {
                ...config,
                defaultVoice: config.defaultVoice || "male-qn-qingse",
            },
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
        defaultValue: 1,
        min: 0.1,
        max: 10,
        step: 0.1,
    },
    {
        name: "pitch",
        titleKey: "apiParam.pitch",
        type: "inputNumber",
        defaultValue: 0,
        min: -12,
        max: 12,
        step: 1,
    },
];

const audioBuffer = (audio: string): Buffer => {
    if (audio.startsWith("data:")) {
        return Buffer.from(audio.split(",", 2)[1] || "", "base64");
    }
    if (/^[0-9a-fA-F]+$/.test(audio) && audio.length % 2 === 0) {
        return Buffer.from(audio, "hex");
    }
    return Buffer.from(audio, "base64");
};

const synthesize = async (
    ctx: ApiCallContext,
    text: string,
    data: any,
    voiceId?: string,
): Promise<string> => {
    const body = {
        model: paramString(
            data,
            "model",
            ctx.config.ttsModel || DEFAULT_TTS_MODEL,
        ),
        text,
        stream: false,
        language_boost: ctx.config.languageBoost || undefined,
        voice_setting: {
            voice_id: voiceId || paramString(data, "speaker", ""),
            speed: paramNumber(data, "speed", 1, 0.5, 2),
            vol: paramNumber(data, "volume", 1, 0.1, 10),
            pitch: paramNumber(data, "pitch", 0, -12, 12),
        },
        audio_setting: {
            sample_rate: 32000,
            bitrate: 128000,
            format: "mp3",
        },
    };
    if (!body.voice_setting.voice_id) {
        throw new ApiError("config", {
            message: t("apiError.voiceRequired"),
        });
    }
    const res = await httpJson({
        method: "POST",
        url: baseUrl(ctx.config) + "/v1/t2a_v2" + groupQuery(ctx.config),
        headers: header(ctx),
        data: body,
        signal: ctx.signal,
        timeout: 180_000,
    });
    checkBaseResp(res);
    const audio = res?.data?.audio;
    if (!audio) {
        throw new ApiError("vendor", {
            detail: truncate(JSON.stringify(res)),
        });
    }
    return await ctx.media.writeBuffer(audioBuffer(audio), "mp3");
};

const cloneVoice = async (
    ctx: ApiCallContext,
    promptAudio: string,
): Promise<string> => {
    const hash = await ctx.media.sha256File(promptAudio);
    const cached = await ctx.assets.get(ctx.serverId, "minimax", "voice", hash);
    if (cached) {
        return cached;
    }
    const audio = await ctx.media.prepareAudio(promptAudio, {
        minSeconds: 10,
        maxSeconds: 300,
        maxBytes: 20 * 1024 * 1024,
    });
    const form = await createForm();
    form.append("purpose", "voice_clone");
    appendFile(form, "file", audio);
    const upload = await httpJson({
        method: "POST",
        url: baseUrl(ctx.config) + "/v1/files/upload" + groupQuery(ctx.config),
        headers: {
            Authorization: `Bearer ${requireSecret(ctx, "apiKey")}`,
            ...formHeaders(form),
        },
        data: form,
        signal: ctx.signal,
        timeout: 300_000,
    });
    checkBaseResp(upload);
    const fileId = upload?.file?.file_id;
    if (!fileId) {
        throw new ApiError("vendor", {
            detail: "file_id missing",
        });
    }
    const voiceId = "mm" + hash.slice(0, 20);
    const res = await httpJson({
        method: "POST",
        url: baseUrl(ctx.config) + "/v1/voice_clone" + groupQuery(ctx.config),
        headers: header(ctx),
        data: {
            file_id: fileId,
            voice_id: voiceId,
        },
        signal: ctx.signal,
        timeout: 300_000,
    });
    checkBaseResp(res);
    await ctx.assets.set(
        ctx.serverId,
        "minimax",
        "voice",
        hash,
        voiceId,
        Date.now() + 7 * 24 * 3600 * 1000,
    );
    return voiceId;
};

const getVoices = async (ctx: ApiCallContext): Promise<ApiVoiceOption[]> => {
    const res = await httpJson({
        method: "POST",
        url: baseUrl(ctx.config) + "/v1/get_voice" + groupQuery(ctx.config),
        headers: header(ctx),
        data: { voice_type: "all" },
        signal: ctx.signal,
        timeout: 60_000,
    });
    checkBaseResp(res);
    const list: ApiVoiceOption[] = [];
    const push = (items: any[]) => {
        for (const item of items || []) {
            const value = item.voice_id || item.voiceId;
            if (!value) {
                continue;
            }
            list.push({
                value: String(value),
                label: String(item.voice_name || item.name || value),
            });
        }
    };
    push(res?.system_voice);
    push(res?.voice_cloning);
    push(res?.voice_generation);
    return list;
};

const createVideo = async (
    ctx: ApiCallContext,
    data: any,
    image?: string | null,
): Promise<string> => {
    const body: any = {
        model: paramString(data, "model", ctx.config.model || DEFAULT_MODEL),
        prompt: String(data?.prompt || "").trim() || undefined,
        prompt_optimizer: true,
        duration: Number(paramString(data, "duration", "6")),
        resolution: paramString(data, "resolution", "768P"),
    };
    if (image) {
        body.first_frame_image = await ctx.media.imageToDataUri(image, {
            maxBytes: 20 * 1024 * 1024,
            maxEdge: 1536,
        });
    }
    const res = await httpJson({
        method: "POST",
        url: baseUrl(ctx.config) + "/v1/video_generation",
        headers: header(ctx),
        data: body,
        signal: ctx.signal,
        timeout: 180_000,
    });
    checkBaseResp(res);
    if (!res?.task_id) {
        throw new ApiError("vendor", {
            detail: truncate(JSON.stringify(res)),
        });
    }
    return String(res.task_id);
};

const waitVideo = async (
    ctx: ApiCallContext,
    taskId: string,
): Promise<string> => {
    const fileId = await poll(
        async () => {
            const res = await httpJson({
                method: "GET",
                url:
                    baseUrl(ctx.config) +
                    "/v1/query/video_generation?task_id=" +
                    encodeURIComponent(taskId),
                headers: header(ctx),
                signal: ctx.signal,
                timeout: 60_000,
            });
            checkBaseResp(res);
            const status = String(res?.status || "").toLowerCase();
            if (status === "fail" || status === "failed") {
                throw new ApiError("vendor", {
                    detail: truncate(JSON.stringify(res)),
                });
            }
            if (status !== "success") {
                return null;
            }
            return res?.file_id ? String(res.file_id) : null;
        },
        {
            interval: 5000,
            timeout: 30 * 60_000,
            signal: ctx.signal,
        },
    );
    const fileRes = await httpJson({
        method: "GET",
        url:
            baseUrl(ctx.config) +
            "/v1/files/retrieve?file_id=" +
            encodeURIComponent(fileId),
        headers: header(ctx),
        signal: ctx.signal,
        timeout: 60_000,
    });
    checkBaseResp(fileRes);
    const url = fileRes?.file?.download_url;
    if (!url) {
        throw new ApiError("vendor", {
            detail: "download_url missing",
        });
    }
    return await downloadToTemp(url, "mp4", {
        signal: ctx.signal,
        maxBytes: 1024 * 1024 * 1024,
    });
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
        defaultValue: config.model || DEFAULT_MODEL,
    },
    {
        name: "duration",
        titleKey: "apiParam.duration",
        type: "select",
        defaultValue: "6",
        options: [
            { value: "6", labelKey: "apiOption.seconds6" },
            { value: "10", labelKey: "apiOption.seconds10" },
        ],
    },
    {
        name: "resolution",
        titleKey: "apiParam.resolution",
        type: "select",
        defaultValue: "768P",
        options: [
            { value: "768P", labelKey: "apiOption.res768" },
            { value: "1080P", labelKey: "apiOption.res1080" },
        ],
    },
];

const minimax: ApiProviderDefinition = {
    id: "minimax",
    titleKey: "apiProvider.minimax.title",
    descriptionKey: "apiProvider.minimax.desc",
    group: "cn",
    docsUrl: "https://platform.minimaxi.com/document",
    accent: "#F97316",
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
            name: "region",
            titleKey: "apiField.region",
            type: "select",
            defaultValue: "cn",
            options: [
                { value: "cn", labelKey: "apiOption.regionCn" },
                { value: "global", labelKey: "apiOption.regionGlobal" },
            ],
        },
        {
            name: "baseUrl",
            titleKey: "apiField.baseUrl",
            type: "input",
            placeholder: BASE_CN,
            helpKey: "apiField.baseUrlHelp",
            advanced: true,
        },
        {
            name: "groupId",
            titleKey: "apiField.groupId",
            type: "input",
            helpKey: "apiProvider.minimax.groupHelp",
            advanced: true,
        },
        {
            name: "defaultVoice",
            titleKey: "apiField.defaultVoice",
            type: "input",
            defaultValue: "male-qn-qingse",
            advanced: true,
        },
        {
            name: "model",
            titleKey: "apiField.defaultModel",
            type: "input",
            defaultValue: DEFAULT_MODEL,
            advanced: true,
        },
        {
            name: "ttsModel",
            titleKey: "apiField.defaultTtsModel",
            type: "input",
            defaultValue: DEFAULT_TTS_MODEL,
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
                    { param: { speaker: ctx.config.defaultVoice } },
                    ctx.config.defaultVoice,
                );
                return {
                    ok: true,
                    verified: true,
                    message: t("apiProvider.testSuccess"),
                    latency: Date.now() - startedAt,
                    sampleUrl,
                };
            },
            voices: getVoices,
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
                    // 克隆音色 7 天不用会被清理；清掉缓存后自动重建一次
                    if (
                        e instanceof ApiError &&
                        /voice|clone|expire|not.?exist/i.test(
                            String(e.detail || e.message),
                        )
                    ) {
                        const hash = await ctx.media.sha256File(promptAudio);
                        await ctx.assets.remove(
                            ctx.serverId,
                            "minimax",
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
            function: "imageToVideo",
            titleKey: "apiCapability.imageToVideo",
            params: videoParams,
            run: async (ctx, data) => {
                const image = await pickImageInput(ctx, data?.images);
                if (!image) {
                    throw new ApiError("config", {
                        message: t("apiError.imageRequired"),
                    });
                }
                const taskId = await createVideo(ctx, data, image);
                return await waitVideo(ctx, taskId);
            },
        },
    ],
};

export default minimax;
