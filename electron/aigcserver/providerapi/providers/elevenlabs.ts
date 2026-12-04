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
import {
    customBaseUrl,
    requireSecret,
    splitTextRecords,
    voiceOptions,
} from "./common";

const BASE_URL = "https://api.elevenlabs.io";
const DEFAULT_MODEL = "eleven_multilingual_v2";
const DEFAULT_VOICE = "21m00Tcm4TlvDq8ikWAM";

const apiBase = (config: ApiConfig): string => customBaseUrl(config, BASE_URL);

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
        url: apiBase(ctx.config) + "/v1/text-to-speech/" + encodeURIComponent(voice),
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
        url: apiBase(ctx.config) + "/v1/voices/add",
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
        url: apiBase(ctx.config) + "/v1/voices",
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

const asrParams = (config: ApiConfig): ApiParamDef[] => [
    {
        name: "model",
        titleKey: "apiParam.model",
        type: "input",
        defaultValue: config.asrModel || "scribe_v1",
    },
    {
        name: "language",
        titleKey: "apiParam.language",
        type: "input",
        placeholder: t("apiParam.languagePlaceholder"),
    },
];

const joinWord = (text: string, word: string): string => {
    if (!text) {
        return word;
    }
    const last = text.slice(-1);
    const first = word.slice(0, 1);
    if (/[A-Za-z0-9]$/.test(last) && /^[A-Za-z0-9]/.test(first)) {
        return text + " " + word;
    }
    return text + word;
};

const recordsFromWords = (words: any[]) => {
    const records: { start: number; end: number; text: string }[] = [];
    let current: { start: number; end: number; text: string } | null = null;
    const flush = () => {
        if (current && current.text.trim()) {
            records.push(current);
        }
        current = null;
    };
    for (const word of words) {
        if (word?.type && word.type !== "word") {
            continue;
        }
        const text = String(word?.text || "").trim();
        if (!text) {
            continue;
        }
        const start = Math.round(Number(word?.start || 0) * 1000);
        const end = Math.round(Number(word?.end || start / 1000) * 1000);
        if (!current) {
            current = { start, end, text };
        } else {
            current.text = joinWord(current.text, text);
            current.end = Math.max(current.end, end);
        }
        if (
            /[。！？!?；;]$/.test(current.text) ||
            current.end - current.start >= 8000
        ) {
            flush();
        }
    }
    flush();
    return records;
};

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
        maxBytes: 100 * 1024 * 1024,
    });
    const form = await createForm();
    appendFile(form, "file", file, {
        filename: ctx.media.baseName(file) + ".mp3",
        contentType: "audio/mpeg",
    });
    form.append(
        "model_id",
        paramString(data, "model", ctx.config.asrModel || "scribe_v1"),
    );
    form.append("timestamps_granularity", "word");
    const language = paramString(data, "language", "").trim();
    if (language) {
        form.append("language_code", language);
    }
    const res = await httpJson({
        method: "POST",
        url: apiBase(ctx.config) + "/v1/speech-to-text",
        headers: {
            "xi-api-key": requireSecret(ctx, "apiKey"),
            ...formHeaders(form),
        },
        data: form,
        signal: ctx.signal,
        timeout: 600_000,
    });
    let records = Array.isArray(res?.words) ? recordsFromWords(res.words) : [];
    if (!records.length && (res?.text || res?.transcription)) {
        const duration = await ctx.media.probeDuration(audio);
        records = splitTextRecords(
            String(res.text || res.transcription),
            Math.round(duration * 1000),
        );
    }
    if (!records.length) {
        throw new ApiError("vendor", {
            message: t("apiError.soundAsrResultEmpty"),
        });
    }
    return { records };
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
            name: "baseUrl",
            titleKey: "apiField.baseUrl",
            type: "input",
            placeholder: BASE_URL,
            helpKey: "apiField.baseUrlHelp",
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
        {
            name: "asrModel",
            titleKey: "apiField.defaultAsrModel",
            type: "input",
            defaultValue: "scribe_v1",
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
        {
            function: "asr",
            titleKey: "apiCapability.asr",
            params: asrParams,
            run: async (ctx, data) => await transcribe(ctx, data),
        },
    ],
};

export default elevenlabs;
