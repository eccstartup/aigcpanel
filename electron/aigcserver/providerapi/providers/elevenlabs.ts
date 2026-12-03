import { t } from "../../../config/lang";
import {
    ApiError,
    appendFile,
    createForm,
    formHeaders,
    httpJson,
    httpRequest,
} from "../http";
import type {
    ApiCallContext,
    ApiConfig,
    ApiParamDef,
    ApiProviderDefinition,
    ApiVoiceOption,
} from "../types";
import { paramNumber, paramString } from "../util";
import { requireSecret, voiceOptions } from "./common";

const BASE_URL = "https://api.elevenlabs.io";
const DEFAULT_MODEL = "eleven_multilingual_v2";
const DEFAULT_VOICE = "21m00Tcm4TlvDq8ikWAM";

const header = (ctx: ApiCallContext) => ({
    "xi-api-key": requireSecret(ctx, "apiKey"),
    "Content-Type": "application/json",
});

const builtinVoices = (): ApiVoiceOption[] => [
    { value: "21m00Tcm4TlvDq8ikWAM", label: t("apiVoice.eleven.rachel") },
    { value: "AZnzlk1XvdvUeBnXmlld", label: t("apiVoice.eleven.domi") },
    { value: "EXAVITQu4vr4xnSDxMaL", label: t("apiVoice.eleven.bella") },
    { value: "ErXwobaYiN019PkySvjV", label: t("apiVoice.eleven.antoni") },
    { value: "MF3mGyEYCl7XYWbV9V6O", label: t("apiVoice.eleven.elli") },
    { value: "TxGEqnHWrfWFTfGW9XjX", label: t("apiVoice.eleven.josh") },
    { value: "VR6AewLTigWG4xSOukaG", label: t("apiVoice.eleven.arnold") },
    { value: "pNInz6obpgDQGcFmaJgB", label: t("apiVoice.eleven.adam") },
];

const params = (config: ApiConfig): ApiParamDef[] => [
    {
        name: "speaker",
        titleKey: "apiParam.voice",
        type: "select",
        options: voiceOptions(
            {
                ...config,
                defaultVoice: config.defaultVoice || DEFAULT_VOICE,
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
        defaultValue: config.ttsModel || DEFAULT_MODEL,
    },
    {
        name: "stability",
        titleKey: "apiParam.stability",
        type: "slider",
        defaultValue: 0.5,
        min: 0,
        max: 1,
        step: 0.05,
    },
    {
        name: "similarity",
        titleKey: "apiParam.similarity",
        type: "slider",
        defaultValue: 0.75,
        min: 0,
        max: 1,
        step: 0.05,
    },
    {
        name: "style",
        titleKey: "apiParam.style",
        type: "slider",
        defaultValue: 0,
        min: 0,
        max: 1,
        step: 0.05,
    },
    {
        name: "speed",
        titleKey: "apiParam.speed",
        type: "inputNumber",
        defaultValue: 1,
        min: 0.7,
        max: 1.2,
        step: 0.05,
    },
];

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
    const voice =
        voiceId ||
        paramString(data, "speaker", ctx.config.defaultVoice || DEFAULT_VOICE);
    if (!voice) {
        throw new ApiError("config", {
            message: t("apiError.voiceRequired"),
        });
    }
    const buffer = await httpRequest<Buffer>({
        method: "POST",
        url: BASE_URL + "/v1/text-to-speech/" + encodeURIComponent(voice),
        headers: {
            ...header(ctx),
            Accept: "audio/mpeg",
        },
        data: {
            text,
            model_id: paramString(
                data,
                "model",
                ctx.config.ttsModel || DEFAULT_MODEL,
            ),
            voice_settings: {
                stability: paramNumber(data, "stability", 0.5, 0, 1),
                similarity_boost: paramNumber(data, "similarity", 0.75, 0, 1),
                style: paramNumber(data, "style", 0, 0, 1),
                use_speaker_boost: true,
                speed: paramNumber(data, "speed", 1, 0.7, 1.2),
            },
        },
        responseType: "arraybuffer",
        timeout: 300_000,
        signal: ctx.signal,
    });
    return await ctx.media.writeBuffer(Buffer.from(buffer), "mp3");
};

const cloneVoice = async (
    ctx: ApiCallContext,
    promptAudio: string,
): Promise<string> => {
    const hash = await ctx.media.sha256File(promptAudio);
    const cached = await ctx.assets.get(
        ctx.serverId,
        "elevenlabs",
        "voice",
        hash,
    );
    if (cached) {
        return cached;
    }
    const audio = await ctx.media.prepareAudio(promptAudio, {
        minSeconds: 10,
        maxSeconds: 180,
        maxBytes: 20 * 1024 * 1024,
    });
    const form = await createForm();
    form.append("name", "aigcpanel-" + hash.slice(0, 8));
    form.append("description", "Created by AigcPanel");
    appendFile(form, "files", audio, {
        filename: "reference.mp3",
        contentType: "audio/mpeg",
    });
    const res = await httpJson({
        method: "POST",
        url: BASE_URL + "/v1/voices/add",
        headers: {
            "xi-api-key": requireSecret(ctx, "apiKey"),
            ...formHeaders(form),
        },
        data: form,
        signal: ctx.signal,
        timeout: 300_000,
    });
    if (!res?.voice_id) {
        throw new ApiError("vendor", {
            detail: JSON.stringify(res).slice(0, 260),
        });
    }
    await ctx.assets.set(
        ctx.serverId,
        "elevenlabs",
        "voice",
        hash,
        String(res.voice_id),
    );
    return String(res.voice_id);
};

const listVoices = async (ctx: ApiCallContext): Promise<ApiVoiceOption[]> => {
    const res = await httpJson({
        method: "GET",
        url: BASE_URL + "/v1/voices",
        headers: header(ctx),
        signal: ctx.signal,
        timeout: 60_000,
    });
    return (res?.voices || [])
        .filter((item: any) => item && item.voice_id)
        .map((item: any) => ({
            value: String(item.voice_id),
            label: String(item.name || item.voice_id),
        }));
};

const elevenlabs: ApiProviderDefinition = {
    id: "elevenlabs",
    titleKey: "apiProvider.elevenlabs.title",
    descriptionKey: "apiProvider.elevenlabs.desc",
    group: "global",
    docsUrl: "https://elevenlabs.io/docs/api-reference",
    accent: "#111827",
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
            name: "defaultVoice",
            titleKey: "apiField.defaultVoice",
            type: "input",
            defaultValue: DEFAULT_VOICE,
            advanced: true,
        },
        {
            name: "ttsModel",
            titleKey: "apiField.defaultTtsModel",
            type: "input",
            defaultValue: DEFAULT_MODEL,
            advanced: true,
        },
    ],
    capabilities: [
        {
            function: "soundTts",
            titleKey: "apiCapability.soundTts",
            params,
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
                            speaker: ctx.config.defaultVoice || DEFAULT_VOICE,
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
            voices: listVoices,
        },
        {
            function: "soundClone",
            titleKey: "apiCapability.soundClone",
            params,
            run: async (ctx, data) => {
                const promptAudio = String(data?.promptAudio || "");
                if (!promptAudio) {
                    throw new ApiError("config", {
                        message: t("apiError.referenceAudioRequired"),
                    });
                }
                const voiceId = await cloneVoice(ctx, promptAudio);
                return await synthesize(
                    ctx,
                    String(data?.text || ""),
                    data,
                    voiceId,
                );
            },
        },
    ],
};

export default elevenlabs;
