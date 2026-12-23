/**
 * RouterPlus cloud endpoints (catalog + connection resolver from the
 * vendored routerplus library).
 *
 * routerplus supplies provider/endpoint metadata, URL templates, auth headers,
 * url_params and example models. For non-chat families it does not translate
 * request/response bodies, so this provider implements the OpenAI-style wire
 * shapes for the families that share them:
 *
 *   text_to_speech -> soundTts
 *   speech_to_text -> asr
 *   image_generation -> textToImage
 *   image_edit -> imageToImage
 *
 * The selected endpoint (`config.target = "<providerId>::<endpointId>"`)
 * decides which capability a record exposes. Async / provider-specific AIGC
 * endpoints are intentionally left out of this first cut.
 */
import { ConfigLang, t } from "../../../config/lang";
import {
    appendFile,
    ApiError,
    createForm,
    downloadToTemp,
    formHeaders,
    httpJson,
    httpRequest,
} from "../http";
import type {
    ApiCallContext,
    ApiCapabilityFunction,
    ApiConfig,
    ApiParamDef,
    ApiProviderDefinition,
} from "../types";
import { paramNumber, paramString, truncate } from "../util";
import { pickImageInput, requireSecret, splitTextRecords } from "./common";
import { saveImageResult } from "./custom";
import { providers } from "../../../../src/vendor/routerplus/catalog";
import { resolveConnection } from "../../../../src/vendor/routerplus/connection";

const FAMILY_FUNCTION: Record<string, ApiCapabilityFunction> = {
    text_to_speech: "soundTts",
    speech_to_text: "asr",
    image_generation: "textToImage",
    image_edit: "imageToImage",
};

/** Only OpenAI-style wire families are handled by the generic adapters. */
const FAMILY_STYLES: Record<string, string[]> = {
    text_to_speech: ["openai_audio_speech", "openai_speech"],
    speech_to_text: ["openai_audio_transcriptions", "openai_transcriptions"],
    image_generation: ["openai_images", "openai_images_generations"],
    image_edit: ["openai_images_edits", "openai_images_edit", "openai_images"],
};

const DEFAULT_IMAGE_MODEL = "gpt-image-1";
const DEFAULT_TTS_MODEL = "gpt-4o-mini-tts";
const DEFAULT_ASR_MODEL = "whisper-1";
const DEFAULT_VOICE = "alloy";

type Target = {
    value: string;
    provider: any;
    endpoint: any;
};

const language = (): "zh" | "en" => {
    return ConfigLang.getLocale().startsWith("en") ? "en" : "zh";
};

const localized = (text: any): string => {
    if (!text) return "";
    return (
        (language() === "en" ? text.en : text.zh) || text.en || text.zh || ""
    );
};

const buildTargets = (): Target[] => {
    const targets: Target[] = [];
    for (const provider of providers as any[]) {
        for (const endpoint of provider.endpoints || []) {
            if (endpoint.transport !== "http") continue;
            const styles = FAMILY_STYLES[endpoint.family];
            if (!styles || !styles.includes(String(endpoint.apiStyle || ""))) {
                continue;
            }
            targets.push({
                value: `${provider.id}::${endpoint.id}`,
                provider,
                endpoint,
            });
        }
    }
    return targets;
};

const TARGETS = buildTargets();
const TARGET_MAP = new Map(TARGETS.map((item) => [item.value, item]));

const targetOf = (config: ApiConfig): Target | null => {
    return TARGET_MAP.get(String(config.target || "")) || null;
};

const defaultModel = (config: ApiConfig, fallback: string): string => {
    const target = targetOf(config);
    return target?.endpoint?.exampleModels?.[0] || fallback;
};

const resolveTargetConnection = (
    ctx: ApiCallContext,
    data: any,
): { conn: any; target: Target } => {
    const target = targetOf(ctx.config);
    if (!target) {
        throw new ApiError("config", {
            message: t("apiError.routerplusEndpointNotFound"),
        });
    }
    let params: Record<string, string> = {};
    const rawParams = String(ctx.config.urlParams || "").trim();
    if (rawParams) {
        let parsed: any;
        try {
            parsed = JSON.parse(rawParams);
        } catch (e) {
            throw new ApiError("config", {
                message: t("apiError.routerplusParamsInvalid"),
            });
        }
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            throw new ApiError("config", {
                message: t("apiError.routerplusParamsInvalid"),
            });
        }
        params = Object.fromEntries(
            Object.entries(parsed).map(([k, v]) => [k, String(v ?? "")]),
        );
    }
    try {
        const conn = resolveConnection({
            provider: target.provider.id,
            endpoint: target.endpoint.id,
            apiKey: requireSecret(ctx, "apiKey"),
            model: paramString(data, "model", defaultModel(ctx.config, "")),
            params,
        });
        return { conn, target };
    } catch (e: any) {
        throw new ApiError("config", { message: e?.message || String(e) });
    }
};

const headersWithoutContentType = (
    headers: Record<string, string>,
): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(headers || {})) {
        if (key.toLowerCase() === "content-type") continue;
        out[key] = value;
    }
    return out;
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
        defaultValue: defaultModel(config, DEFAULT_IMAGE_MODEL),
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
        defaultValue: defaultModel(config, DEFAULT_TTS_MODEL),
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

const asrParams = (config: ApiConfig): ApiParamDef[] => [
    {
        name: "model",
        titleKey: "apiParam.model",
        type: "input",
        defaultValue: defaultModel(config, DEFAULT_ASR_MODEL),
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

const generateImage = async (
    ctx: ApiCallContext,
    data: any,
): Promise<string> => {
    const prompt = String(data?.prompt || "").trim();
    if (!prompt) {
        throw new ApiError("config", {
            message: t("apiError.promptRequired"),
        });
    }
    const { conn } = resolveTargetConnection(ctx, data);
    const payload: Record<string, any> = {
        model: paramString(
            data,
            "model",
            defaultModel(ctx.config, DEFAULT_IMAGE_MODEL),
        ),
        prompt,
    };
    const size = paramString(data, "size", "").trim();
    if (size) payload.size = size;
    const res = await httpJson({
        method: "POST",
        url: conn.url,
        headers: { ...conn.headers },
        data: payload,
        signal: ctx.signal,
        timeout: 600_000,
    });
    return await saveImageResult(ctx, res);
};

const editImage = async (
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
    const { conn } = resolveTargetConnection(ctx, data);
    const form = await createForm();
    form.append(
        "model",
        paramString(
            data,
            "model",
            defaultModel(ctx.config, DEFAULT_IMAGE_MODEL),
        ),
    );
    form.append("prompt", prompt);
    const size = paramString(data, "size", "").trim();
    if (size) form.append("size", size);
    // Only OpenAI's official edit endpoint expects the `images` array; most
    // compatible providers accept the single `image` field.
    appendFile(form, "image", image, {
        contentType: ctx.media.imageMime(image),
    });
    const res = await httpJson({
        method: "POST",
        url: conn.url,
        headers: {
            ...headersWithoutContentType(conn.headers),
            ...formHeaders(form),
        },
        data: form,
        signal: ctx.signal,
        timeout: 600_000,
    });
    return await saveImageResult(ctx, res);
};

const synthesize = async (ctx: ApiCallContext, data: any): Promise<string> => {
    const text = String(data?.text || "").trim();
    if (!text) {
        throw new ApiError("config", {
            message: t("apiError.textRequired"),
        });
    }
    const { conn } = resolveTargetConnection(ctx, data);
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
            defaultModel(ctx.config, DEFAULT_TTS_MODEL),
        ),
        input: text,
        voice,
        response_format: "mp3",
    };
    const speed = paramNumber(data, "speed", 1, 0.25, 4);
    if (speed !== 1) payload.speed = speed;
    const raw = await httpRequest<any>({
        method: "POST",
        url: conn.url,
        headers: { ...conn.headers, Accept: "audio/mpeg" },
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
    // A few gateways answer with JSON (base64 or URL) instead of audio bytes.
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
    const { conn } = resolveTargetConnection(ctx, data);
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
                defaultModel(ctx.config, DEFAULT_ASR_MODEL),
            ),
        );
        if (verbose) {
            form.append("response_format", "verbose_json");
            form.append("timestamp_granularities[]", "segment");
        } else {
            form.append("response_format", "json");
        }
        const languageValue = paramString(data, "language", "").trim();
        if (languageValue) form.append("language", languageValue);
        const prompt = String(data?.prompt || "").trim();
        if (prompt) form.append("prompt", prompt);
        return form;
    };
    const request = async (verbose: boolean): Promise<any> => {
        const form = await buildForm(verbose);
        return await httpJson({
            method: "POST",
            url: conn.url,
            headers: {
                ...headersWithoutContentType(conn.headers),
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
        // Models such as gpt-4o-transcribe do not support verbose_json; retry once.
        if (
            e instanceof ApiError &&
            (e.status === 400 || e.status === 415 || e.status === 422)
        ) {
            res = await request(false);
        } else {
            throw e;
        }
    }
    const segments = res?.segments || res?.data?.segments || [];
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

const capabilityDefs = [
    {
        function: "textToImage" as ApiCapabilityFunction,
        titleKey: "apiCapability.textToImage",
        params: imageParams,
        run: generateImage,
    },
    {
        function: "imageToImage" as ApiCapabilityFunction,
        titleKey: "apiCapability.imageToImage",
        params: imageParams,
        run: async (ctx: ApiCallContext, data: any) => {
            const input = await pickImageInput(
                ctx,
                data?.image || data?.images,
            );
            if (!input) {
                throw new ApiError("config", {
                    message: t("apiError.imageRequired"),
                });
            }
            return await editImage(ctx, data, input);
        },
    },
    {
        function: "soundTts" as ApiCapabilityFunction,
        titleKey: "apiCapability.soundTts",
        params: ttsParams,
        run: synthesize,
    },
    {
        function: "asr" as ApiCapabilityFunction,
        titleKey: "apiCapability.asr",
        params: asrParams,
        run: transcribe,
    },
];

const routerplus: ApiProviderDefinition = {
    id: "routerplus",
    titleKey: "apiProvider.routerplus.title",
    descriptionKey: "apiProvider.routerplus.desc",
    group: "custom",
    docsUrl: "https://github.com/eccstartup/routerplus",
    accent: "#0EA5E9",
    fields: [
        {
            name: "target",
            titleKey: "apiField.routerplusTarget",
            type: "select",
            required: true,
            helpKey: "apiField.routerplusTargetHelp",
            options: TARGETS.map((item) => ({
                value: item.value,
                label: `${localized(item.provider.displayName)} · ${localized(item.endpoint.label)} (${item.endpoint.id} · ${item.endpoint.apiStyle})`,
            })),
        },
        {
            name: "apiKey",
            titleKey: "apiField.apiKey",
            type: "password",
            secret: true,
            required: true,
            placeholderKey: "apiField.apiKeyPlaceholder",
        },
        {
            name: "urlParams",
            titleKey: "apiField.routerplusParams",
            type: "input",
            advanced: true,
            placeholder: '{"account_id":"..."}',
            helpKey: "apiField.routerplusParamsHelp",
        },
    ],
    capabilities: capabilityDefs,
    capabilitiesFor: (config: ApiConfig) => {
        const target = targetOf(config);
        const fn = target ? FAMILY_FUNCTION[target.endpoint.family] : undefined;
        if (!fn) return [];
        return capabilityDefs.filter((item) => item.function === fn);
    },
};

export default routerplus;
