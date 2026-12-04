import { t } from "../../../config/lang";
import { ApiError, downloadToTemp, httpJson } from "../http";
import type {
    ApiCallContext,
    ApiConfig,
    ApiParamDef,
    ApiProviderDefinition,
} from "../types";
import { paramString, truncate } from "../util";
import { customBaseUrl, requireSecret } from "./common";

const BASE_URL = "https://qianfan.baidubce.com/v2";
const DEFAULT_IMAGE_MODEL = "irag-1.0";

const apiBase = (config: ApiConfig): string => {
    let base = customBaseUrl(config, BASE_URL);
    if (!/\/v\d+$/i.test(base)) {
        base += "/v2";
    }
    return base;
};

const headers = (ctx: ApiCallContext): Record<string, string> => ({
    Authorization: `Bearer ${requireSecret(ctx, "apiKey")}`,
    "Content-Type": "application/json",
});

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
        defaultValue: config.imageModel || DEFAULT_IMAGE_MODEL,
    },
    {
        name: "size",
        titleKey: "apiParam.size",
        type: "select",
        defaultValue: "1024x1024",
        options: [
            { value: "1024x1024", labelKey: "apiOption.sizeSmallSquare" },
            { value: "1280x720", labelKey: "apiOption.size16x9" },
            { value: "720x1280", labelKey: "apiOption.size9x16" },
            { value: "1024x768", labelKey: "apiOption.sizeLandscape" },
            { value: "768x1024", labelKey: "apiOption.sizePortrait" },
        ],
    },
];

const generate = async (
    ctx: ApiCallContext,
    data: any,
): Promise<string> => {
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
                ctx.config.imageModel || DEFAULT_IMAGE_MODEL,
            ),
            prompt,
            size: paramString(data, "size", "1024x1024"),
            n: 1,
            response_format: "url",
        },
        signal: ctx.signal,
        timeout: 600_000,
    });
    const item = res?.data?.[0];
    if (item?.b64_image) {
        return await ctx.media.writeBase64(String(item.b64_image), "png");
    }
    if (item?.url) {
        return await downloadToTemp(item.url, "png", {
            signal: ctx.signal,
            maxBytes: 200 * 1024 * 1024,
        });
    }
    throw new ApiError("vendor", {
        detail: truncate(JSON.stringify(res)),
    });
};

const qianfan: ApiProviderDefinition = {
    id: "qianfan",
    titleKey: "apiProvider.qianfan.title",
    descriptionKey: "apiProvider.qianfan.desc",
    group: "cn",
    docsUrl: "https://cloud.baidu.com/doc/WENXINWORKSHOP/index.html",
    accent: "#2932E1",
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
    ],
    capabilities: [
        {
            function: "textToImage",
            titleKey: "apiCapability.textToImage",
            params,
            run: async (ctx, data) => await generate(ctx, data),
        },
    ],
};

export default qianfan;
