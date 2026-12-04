import { t } from "../../../config/lang";
import {
    ApiError,
    appendFile,
    createForm,
    formHeaders,
    httpJson,
} from "../http";
import type {
    ApiCallContext,
    ApiConfig,
    ApiParamDef,
    ApiProviderDefinition,
} from "../types";
import { paramString, truncate } from "../util";
import {
    customBaseUrl,
    pickImageInput,
    requireSecret,
    splitTextRecords,
} from "./common";

const BASE_URL = "https://api.openai.com/v1";
const DEFAULT_MODEL = "gpt-image-1.5";

const apiBase = (config: ApiConfig): string => customBaseUrl(config, BASE_URL);

const headers = (ctx: ApiCallContext): Record<string, string> => {
    const result: Record<string, string> = {
        Authorization: `Bearer ${requireSecret(ctx, "apiKey")}`,
        "Content-Type": "application/json",
    };
    if (ctx.config.organization) {
        result["OpenAI-Organization"] = String(ctx.config.organization);
    }
    return result;
};

const params = (config: ApiConfig): ApiParamDef[] => [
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
        defaultValue: config.imageModel || DEFAULT_MODEL,
    },
    {
        name: "size",
        titleKey: "apiParam.size",
        type: "select",
        defaultValue: "1024x1024",
        options: [
            { value: "1024x1024", labelKey: "apiOption.sizeSmallSquare" },
            { value: "1536x1024", labelKey: "apiOption.sizeLandscape" },
            { value: "1024x1536", labelKey: "apiOption.sizePortrait" },
            { value: "auto", labelKey: "apiOption.sizeAuto" },
        ],
    },
    {
        name: "quality",
        titleKey: "apiParam.quality",
        type: "select",
        defaultValue: "high",
        options: [
            { value: "high", labelKey: "apiOption.qualityHigh" },
            { value: "medium", labelKey: "apiOption.qualityMedium" },
            { value: "low", labelKey: "apiOption.qualityLow" },
            { value: "auto", labelKey: "apiOption.qualityAuto" },
        ],
    },
    {
        name: "background",
        titleKey: "apiParam.background",
        type: "select",
        defaultValue: "auto",
        options: [
            { value: "auto", labelKey: "apiOption.backgroundAuto" },
            {
                value: "transparent",
                labelKey: "apiOption.backgroundTransparent",
            },
            { value: "opaque", labelKey: "apiOption.backgroundOpaque" },
        ],
    },
];

const saveResult = async (ctx: ApiCallContext, res: any): Promise<string> => {
    const item = res?.data?.[0];
    if (!item) {
        throw new ApiError("vendor", {
            detail: truncate(JSON.stringify(res)),
        });
    }
    if (item.b64_json) {
        return await ctx.media.writeBase64(item.b64_json, "png");
    }
    if (item.url) {
        throw new ApiError("vendor", {
            detail: "unexpected url response; configure b64_json",
        });
    }
    throw new ApiError("vendor", {
        message: t("apiError.emptyResult", { label: "image" }),
    });
};

const generate = async (ctx: ApiCallContext, data: any): Promise<string> => {
    const prompt = String(data?.prompt || "").trim();
    if (!prompt) {
        throw new ApiError("config", {
            message: t("apiError.promptRequired"),
        });
    }
    const res = await httpJson({
        method: "POST",
        url: apiBase(ctx.config) + "/images/generations",
        headers: headers(ctx),
        data: {
            model: paramString(
                data,
                "model",
                ctx.config.imageModel || DEFAULT_MODEL,
            ),
            prompt,
            size: paramString(data, "size", "1024x1024"),
            quality: paramString(data, "quality", "high"),
            background: paramString(data, "background", "auto"),
            output_format: "png",
        },
        signal: ctx.signal,
        timeout: 600_000,
    });
    return await saveResult(ctx, res);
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
        paramString(data, "model", ctx.config.imageModel || DEFAULT_MODEL),
    );
    form.append("prompt", prompt);
    form.append("size", paramString(data, "size", "1024x1024"));
    form.append("quality", paramString(data, "quality", "high"));
    appendFile(form, "image", image, {
        contentType: ctx.media.imageMime(image),
    });
    const res = await httpJson({
        method: "POST",
        url: apiBase(ctx.config) + "/images/edits",
        headers: {
            Authorization: `Bearer ${requireSecret(ctx, "apiKey")}`,
            ...formHeaders(form),
        },
        data: form,
        signal: ctx.signal,
        timeout: 600_000,
    });
    return await saveResult(ctx, res);
};

const asrParams = (config: ApiConfig): ApiParamDef[] => [
    {
        name: "model",
        titleKey: "apiParam.model",
        type: "input",
        defaultValue: config.asrModel || "whisper-1",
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
    const form = await createForm();
    appendFile(form, "file", file, {
        filename: ctx.media.baseName(file) + ".mp3",
        contentType: "audio/mpeg",
    });
    form.append(
        "model",
        paramString(data, "model", ctx.config.asrModel || "whisper-1"),
    );
    form.append("response_format", "verbose_json");
    form.append("timestamp_granularities[]", "segment");
    const language = paramString(data, "language", "").trim();
    if (language) {
        form.append("language", language);
    }
    const prompt = String(data?.prompt || "").trim();
    if (prompt) {
        form.append("prompt", prompt);
    }
    const res = await httpJson({
        method: "POST",
        url: apiBase(ctx.config) + "/audio/transcriptions",
        headers: {
            Authorization: `Bearer ${requireSecret(ctx, "apiKey")}`,
            ...formHeaders(form),
        },
        data: form,
        signal: ctx.signal,
        timeout: 600_000,
    });
    const segments = Array.isArray(res?.segments) ? res.segments : [];
    let records = segments
        .map((item: any) => ({
            start: Math.round(Number(item?.start || 0) * 1000),
            end: Math.round(Number(item?.end || 0) * 1000),
            text: String(item?.text || "").trim(),
        }))
        .filter((item: any) => item.text);
    if (!records.length && res?.text) {
        const duration = await ctx.media.probeDuration(audio);
        records = splitTextRecords(String(res.text), Math.round(duration * 1000));
    }
    if (!records.length) {
        throw new ApiError("vendor", {
            message: t("apiError.soundAsrResultEmpty"),
        });
    }
    return { records };
};

const openai: ApiProviderDefinition = {
    id: "openai",
    titleKey: "apiProvider.openai.title",
    descriptionKey: "apiProvider.openai.desc",
    group: "global",
    docsUrl: "https://platform.openai.com/docs/api-reference/images",
    accent: "#10A37F",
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
            name: "organization",
            titleKey: "apiField.organization",
            type: "input",
            advanced: true,
        },
        {
            name: "imageModel",
            titleKey: "apiField.defaultImageModel",
            type: "input",
            defaultValue: DEFAULT_MODEL,
            advanced: true,
        },
        {
            name: "asrModel",
            titleKey: "apiField.defaultAsrModel",
            type: "input",
            defaultValue: "whisper-1",
            advanced: true,
        },
    ],
    capabilities: [
        {
            function: "textToImage",
            titleKey: "apiCapability.textToImage",
            params,
            run: async (ctx, data) => await generate(ctx, data),
            test: async (ctx) => {
                const startedAt = Date.now();
                await httpJson({
                    method: "GET",
                    url: apiBase(ctx.config) + "/models",
                    headers: headers(ctx),
                    signal: ctx.signal,
                    timeout: 30_000,
                });
                return {
                    ok: true,
                    verified: true,
                    message: t("apiProvider.testSuccess"),
                    latency: Date.now() - startedAt,
                };
            },
        },
        {
            function: "imageToImage",
            titleKey: "apiCapability.imageToImage",
            params,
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
            function: "asr",
            titleKey: "apiCapability.asr",
            params: asrParams,
            run: async (ctx, data) => await transcribe(ctx, data),
        },
    ],
};

export default openai;
