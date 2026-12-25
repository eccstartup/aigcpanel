import { t } from "../../config/lang";
import { isDev } from "../../lib/env";
import { ApiError } from "./http";
import type {
    ApiCapabilityDef,
    ApiCapabilityFunction,
    ApiConfig,
    ApiFunctionDef,
    ApiOptionDef,
    ApiParamDef,
    ApiProviderDefinition,
    ApiProviderField,
    ApiProviderFieldDef,
    ApiProviderManifest,
} from "./types";
import kling from "./providers/kling";
import minimax from "./providers/minimax";
import volcengineArk from "./providers/volcengineArk";
import volcengineSpeech from "./providers/volcengineSpeech";
import aliyunBailian from "./providers/aliyunBailian";
import elevenlabs from "./providers/elevenlabs";
import heygen from "./providers/heygen";
import did from "./providers/did";
import hedra from "./providers/hedra";
import openai from "./providers/openai";
import gemini from "./providers/gemini";
import zhipu from "./providers/zhipu";
import qianfan from "./providers/qianfan";
import siliconflow from "./providers/siliconflow";
import vidu from "./providers/vidu";
import stability from "./providers/stability";
import bfl from "./providers/bfl";
import fal from "./providers/fal";
import custom from "./providers/custom";
import routerplus from "./providers/routerplus";
import mock from "./providers/mock";

const definitions: ApiProviderDefinition[] = [
    kling,
    minimax,
    volcengineArk,
    volcengineSpeech,
    aliyunBailian,
    zhipu,
    qianfan,
    siliconflow,
    vidu,
    elevenlabs,
    heygen,
    did,
    hedra,
    openai,
    gemini,
    stability,
    bfl,
    fal,
    custom,
    routerplus,
    mock,
];

export const allProviderDefinitions = (): ApiProviderDefinition[] => {
    return definitions;
};

export const getProviderDefinition = (
    id: string,
): ApiProviderDefinition | null => {
    return definitions.find((item) => item.id === id) || null;
};

export const getProviderDefinitionOrThrow = (
    id: string,
): ApiProviderDefinition => {
    const provider = getProviderDefinition(id);
    if (!provider) {
        throw new ApiError("unsupported", {
            message: t("apiError.providerNotFound", { provider: id || "-" }),
        });
    }
    return provider;
};

const resolveOptionLabel = (option: ApiOptionDef): string => {
    if (option.label) {
        return option.label;
    }
    if (option.labelKey) {
        return t(option.labelKey);
    }
    return String(option.value);
};

const resolveParamDef = (param: ApiParamDef): any => {
    const result: any = {
        name: param.name,
        type: param.type,
        title: t(param.titleKey),
        defaultValue: param.defaultValue,
        placeholder: param.placeholder ? t(param.placeholder) : undefined,
        tips: param.tips ? t(param.tips) : undefined,
        required: !!param.required,
        min: param.min,
        max: param.max,
        step: param.step,
        sliderMarks: param.sliderMarks,
        extensions: param.extensions,
        opt: param.opt,
        filterable: param.filterable,
        allowCreate: param.allowCreate,
        allowClear: param.allowClear,
    };
    if (param.options) {
        result.options = param.options.map((option) => ({
            value: option.value,
            label: resolveOptionLabel(option),
        }));
    }
    if (result.defaultValue === undefined && result.options?.length) {
        result.defaultValue = result.options[0].value;
    }
    return result;
};

export const resolveParams = (params: ApiParamDef[]): any[] => {
    return (params || []).map(resolveParamDef);
};

export const resolveFields = (
    fields: ApiProviderFieldDef[],
): ApiProviderField[] => {
    return (fields || []).map((field) => ({
        name: field.name,
        title: t(field.titleKey),
        type: field.type,
        secret: !!field.secret,
        required: !!field.required,
        defaultValue: field.defaultValue,
        placeholder: field.placeholderKey
            ? t(field.placeholderKey)
            : field.placeholder,
        help: field.helpKey ? t(field.helpKey) : undefined,
        options: field.options
            ? field.options.map((option) => ({
                  value: option.value,
                  label: resolveOptionLabel(option),
              }))
            : undefined,
        advanced: !!field.advanced,
    }));
};

export const resolveConfig = (
    provider: ApiProviderDefinition,
    config: ApiConfig,
): ApiConfig => {
    const result: ApiConfig = {
        provider: provider.id,
        ...(config || {}),
    };
    for (const field of provider.fields) {
        if (field.secret) {
            continue;
        }
        if (
            result[field.name] === undefined &&
            field.defaultValue !== undefined
        ) {
            result[field.name] = field.defaultValue;
        }
    }
    return result;
};

export const resolveCapabilities = (
    provider: ApiProviderDefinition,
    config: ApiConfig,
): ApiCapabilityDef[] => {
    if (provider.capabilitiesFor) {
        return provider.capabilitiesFor(
            resolveConfig(provider, config || { provider: provider.id }),
        );
    }
    return provider.capabilities;
};

export const buildFunctions = (
    provider: ApiProviderDefinition,
    config: ApiConfig,
): { [fn: string]: ApiFunctionDef } => {
    const resolved = resolveConfig(
        provider,
        config || { provider: provider.id },
    );
    const result: { [fn: string]: ApiFunctionDef } = {};
    for (const capability of resolveCapabilities(provider, resolved)) {
        result[capability.function] = {
            title: t(capability.titleKey),
            content: "",
            param: resolveParams(capability.params(resolved)),
        };
    }
    return result;
};

export const functionNamesOf = (
    provider: ApiProviderDefinition,
): ApiCapabilityFunction[] => {
    return provider.capabilities.map((item) => item.function);
};

/** 记录里持久化的 functions 顺序稳定，避免每次启动顺序变化 */
export const capabilityOrder: ApiCapabilityFunction[] = [
    "videoGen",
    "soundTts",
    "soundClone",
    "textToVideo",
    "imageToVideo",
    "textToImage",
    "imageToImage",
    "asr",
];

export const sortFunctions = (functions: string[]): string[] => {
    return [...functions].sort(
        (a, b) =>
            capabilityOrder.indexOf(a as ApiCapabilityFunction) -
            capabilityOrder.indexOf(b as ApiCapabilityFunction),
    );
};

export const buildManifest = (
    provider: ApiProviderDefinition,
): ApiProviderManifest => {
    return {
        id: provider.id,
        title: t(provider.titleKey),
        description: t(provider.descriptionKey),
        group: provider.group,
        docsUrl: provider.docsUrl,
        accent: provider.accent,
        fields: resolveFields(
            provider.fieldsFor ? provider.fieldsFor() : provider.fields,
        ),
        capabilities: provider.capabilities.map((capability) => ({
            function: capability.function,
            title: t(capability.titleKey),
        })),
        devOnly: provider.devOnly,
    };
};

export const listManifests = (option?: {
    includeDev?: boolean;
}): ApiProviderManifest[] => {
    const includeDev =
        option?.includeDev === undefined ? isDev : option.includeDev;
    const order: Record<string, number> = {
        cn: 0,
        global: 1,
        custom: 2,
        dev: 3,
    };
    return definitions
        .filter((item) => includeDev || !item.devOnly)
        .sort((a, b) => {
            const groupDiff = (order[a.group] ?? 9) - (order[b.group] ?? 9);
            if (groupDiff !== 0) {
                return groupDiff;
            }
            return definitions.indexOf(a) - definitions.indexOf(b);
        })
        .map(buildManifest);
};

export const friendlyProviderName = (id: string): string => {
    const provider = getProviderDefinition(id);
    if (!provider) {
        return id || "-";
    }
    return t(provider.titleKey);
};
