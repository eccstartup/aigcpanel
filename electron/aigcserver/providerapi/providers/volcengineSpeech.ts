import { t } from "../../../config/lang";
import { ApiError, httpJson, httpRequest, vendorMessage } from "../http";
import type {
    ApiCallContext,
    ApiConfig,
    ApiParamDef,
    ApiProviderDefinition,
    ApiVoiceOption,
} from "../types";
import { paramNumber, paramString, randomId, truncate } from "../util";
import {
    customBaseUrl,
    readBase64,
    requireSecret,
    splitTextRecords,
    voiceOptions,
} from "./common";

const TTS_URL = "/api/v3/tts/unidirectional";
const ASR_URL = "/api/v3/auc/bigmodel/recognize/flash";
const BASE_URL = "https://openspeech.bytedance.com";
const apiBase = (config: ApiConfig): string => customBaseUrl(config, BASE_URL);
const RESOURCE_ID = "seed-tts-2.0";
const ASR_RESOURCE_ID = "volc.bigasr.auc_turbo";

const builtinVoices = (): ApiVoiceOption[] => [
    { value: "zh_female_vv_uranus_bigtts", label: t("apiVoice.volc.vv") },
    {
        value: "zh_female_cancan_uranus_bigtts",
        label: t("apiVoice.volc.cancan"),
    },
    {
        value: "zh_female_shuangkuaisisi_uranus_bigtts",
        label: t("apiVoice.volc.sisi"),
    },
    {
        value: "zh_female_tianmeixiaoyuan_uranus_bigtts",
        label: t("apiVoice.volc.tianmei"),
    },
    {
        value: "zh_male_wennuanahu_uranus_bigtts",
        label: t("apiVoice.volc.ahu"),
    },
    {
        value: "zh_male_yangguangqingnian_uranus_bigtts",
        label: t("apiVoice.volc.qingnian"),
    },
    {
        value: "zh_female_meilinvyou_uranus_bigtts",
        label: t("apiVoice.volc.nvyou"),
    },
];

const params = (config: ApiConfig): ApiParamDef[] => [
    {
        name: "speaker",
        titleKey: "apiParam.voice",
        type: "select",
        options: voiceOptions(
            {
                ...config,
                defaultVoice:
                    config.defaultVoice || "zh_female_vv_uranus_bigtts",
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
        min: 0.2,
        max: 3,
        step: 0.1,
    },
    {
        name: "volume",
        titleKey: "apiParam.volume",
        type: "inputNumber",
        defaultValue: 1,
        min: 0.1,
        max: 3,
        step: 0.1,
    },
];

/**
 * 火山 V3 单向流式响应是多个 JSON 对象拼接（不是标准 SSE），
 * 与旧 voiceapi.ts 的解析方式保持一致。
 */
const parseStream = (raw: string): Buffer => {
    const parts: string[] = [];
    let errMsg = "";
    const handle = (obj: any) => {
        if (!obj || typeof obj !== "object") {
            return;
        }
        const header = obj.header;
        if (header && header.code && header.code !== 0) {
            errMsg = `${header.code}: ${header.message || ""}`;
            return;
        }
        if (obj.code === 0 && obj.data) {
            parts.push(obj.data);
        } else if (obj.code && obj.code !== 0 && obj.code !== 20000000) {
            errMsg = `${obj.code}: ${obj.message || obj.msg || ""}`;
        }
    };
    try {
        handle(JSON.parse(raw));
    } catch (e) {
        // ignore
    }
    for (const line of raw.split("\n")) {
        const s = line.replace(/^data:\s*/, "").trim();
        if (!s) {
            continue;
        }
        try {
            handle(JSON.parse(s));
        } catch (e) {
            // ignore
        }
    }
    if (parts.length === 0) {
        const matches = raw.match(/\{"code"\s*:\s*\d+[^{}]*\}/g) || [];
        for (const m of matches) {
            try {
                handle(JSON.parse(m));
            } catch (e) {
                // ignore
            }
        }
    }
    if (parts.length === 0) {
        throw new ApiError("vendor", {
            detail: errMsg || raw.slice(0, 300),
        });
    }
    return Buffer.concat(parts.map((item) => Buffer.from(item, "base64")));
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
    const raw = await httpRequest<string>({
        method: "POST",
        url: apiBase(ctx.config) + TTS_URL,
        headers: {
            "Content-Type": "application/json",
            "X-Api-Key": requireSecret(ctx, "apiKey"),
            "X-Api-Resource-Id": ctx.config.resourceId || RESOURCE_ID,
            "X-Api-Request-Id": randomId(),
        },
        data: {
            user: { uid: "aigcpanel" },
            req_params: {
                text,
                speaker: paramString(
                    data,
                    "speaker",
                    ctx.config.defaultVoice || "zh_female_vv_uranus_bigtts",
                ),
                audio_params: { format: "mp3", sample_rate: 24000 },
                speed_ratio: paramNumber(data, "speed", 1, 0.2, 3),
                volume_ratio: paramNumber(data, "volume", 1, 0.1, 3),
            },
        },
        responseType: "text",
        timeout: 180_000,
        signal: ctx.signal,
    });
    const buffer = parseStream(
        typeof raw === "string" ? raw : JSON.stringify(raw),
    );
    return await ctx.media.writeBuffer(buffer, "mp3");
};

const asrParams = (config: ApiConfig): ApiParamDef[] => [
    {
        name: "model",
        titleKey: "apiParam.model",
        type: "input",
        defaultValue: config.asrModel || "bigmodel",
    },
];

/**
 * 豆包大模型录音文件识别极速版：单次请求同步返回结果，支持 mp3 与时间戳。
 */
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
    // Base64 后体积膨胀约 1/3，控制在厂商 20MB 上限以内。
    const file = await ctx.media.prepareAudio(audio, {
        maxBytes: 14 * 1024 * 1024,
    });
    const res: any = await httpJson({
        method: "POST",
        url: apiBase(ctx.config) + ASR_URL,
        headers: {
            "Content-Type": "application/json",
            "X-Api-Key": requireSecret(ctx, "apiKey"),
            "X-Api-Resource-Id":
                ctx.config.asrResourceId || ASR_RESOURCE_ID,
            "X-Api-Request-Id": randomId(),
            "X-Api-Sequence": "-1",
        },
        data: {
            user: { uid: "aigcpanel" },
            audio: { data: readBase64(file), format: "mp3" },
            request: {
                model_name: paramString(
                    data,
                    "model",
                    ctx.config.asrModel || "bigmodel",
                ),
                enable_punc: true,
                enable_itn: true,
                show_utterances: true,
            },
        },
        raw: true,
        signal: ctx.signal,
        timeout: 600_000,
    });
    const statusCode = String(
        res?.headers?.["x-api-status-code"] || "",
    ).trim();
    if (statusCode && statusCode !== "20000000") {
        throw new ApiError("vendor", {
            vendorCode: statusCode,
            detail:
                truncate(String(res?.headers?.["x-api-message"] || ""), 260) ||
                vendorMessage(res?.data),
        });
    }
    const body = res?.data || {};
    const result = body.result || body.data?.result || {};
    let records = (Array.isArray(result.utterances) ? result.utterances : [])
        .map((item: any) => ({
            start: Math.round(Number(item?.start_time || 0)),
            end: Math.round(Number(item?.end_time || 0)),
            text: String(item?.text || "").trim(),
        }))
        .filter((item: any) => item.text);
    if (!records.length && result.text) {
        let durationMs = Number(body.audio_info?.duration || 0);
        if (!durationMs) {
            durationMs = Math.round((await ctx.media.probeDuration(file)) * 1000);
        }
        records = splitTextRecords(String(result.text), durationMs);
    }
    if (!records.length) {
        throw new ApiError("vendor", {
            message: t("apiError.soundAsrResultEmpty"),
            detail: vendorMessage(body),
        });
    }
    return { records };
};

const volcengineSpeech: ApiProviderDefinition = {
    id: "volcengineSpeech",
    titleKey: "apiProvider.volcengineSpeech.title",
    descriptionKey: "apiProvider.volcengineSpeech.desc",
    group: "cn",
    docsUrl: "https://www.volcengine.com/docs/6561/1598757",
    accent: "#3B82F6",
    fields: [
        {
            name: "apiKey",
            titleKey: "apiField.apiKey",
            type: "password",
            secret: true,
            required: true,
            placeholderKey: "apiField.apiKeyPlaceholder",
            helpKey: "apiProvider.volcengineSpeech.keyHelp",
        },
        {
            name: "baseUrl",
            titleKey: "apiField.baseUrl",
            type: "input",
            placeholder: BASE_URL,
            helpKey: "apiField.baseUrlHelp",
        },
        {
            name: "resourceId",
            titleKey: "apiField.resourceId",
            type: "input",
            defaultValue: RESOURCE_ID,
            advanced: true,
            helpKey: "apiProvider.volcengineSpeech.resourceHelp",
        },
        {
            name: "defaultVoice",
            titleKey: "apiField.defaultVoice",
            type: "input",
            defaultValue: "zh_female_vv_uranus_bigtts",
            advanced: true,
        },
        {
            name: "asrModel",
            titleKey: "apiField.defaultAsrModel",
            type: "input",
            defaultValue: "bigmodel",
            advanced: true,
        },
        {
            name: "asrResourceId",
            titleKey: "apiField.asrResourceId",
            type: "input",
            defaultValue: ASR_RESOURCE_ID,
            advanced: true,
            helpKey: "apiField.asrResourceIdHelp",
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
                            speaker:
                                ctx.config.defaultVoice ||
                                "zh_female_vv_uranus_bigtts",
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
            function: "asr",
            titleKey: "apiCapability.asr",
            params: asrParams,
            run: async (ctx, data) => await transcribe(ctx, data),
        },
    ],
};

export default volcengineSpeech;
