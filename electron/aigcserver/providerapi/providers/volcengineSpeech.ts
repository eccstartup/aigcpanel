import { t } from "../../../config/lang";
import { ApiError, httpRequest } from "../http";
import type {
    ApiCallContext,
    ApiConfig,
    ApiParamDef,
    ApiProviderDefinition,
    ApiVoiceOption,
} from "../types";
import { paramNumber, paramString, randomId } from "../util";
import { requireSecret, voiceOptions } from "./common";

const TTS_URL = "https://openspeech.bytedance.com/api/v3/tts/unidirectional";
const RESOURCE_ID = "seed-tts-2.0";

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
        url: TTS_URL,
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
    ],
};

export default volcengineSpeech;
