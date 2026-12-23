/**
 * 云厂商 AIGC API 适配层类型定义。
 *
 * 一个 provider 描述「厂商」：鉴权字段 + 若干能力（语音合成、音色克隆、数字人、
 * 文生视频、图生视频、文生图、图生图）。ApiServer 会把每个能力动态挂成
 * ServerContext 上的方法，因此创作页 / 任务队列 / HTTP / CLI 全部复用同一套调用链。
 *
 * 约束：
 * - 能力实现只返回本地文件绝对路径（上层 hubSave 不接受 URL）。
 * - 密钥字段（secret=true）不进入 apiConfig，只写入主进程加密存储。
 * - 所有面向用户的 title / description / 参数标题都由注册表统一翻译。
 */

export type ApiProviderGroup = "cn" | "global" | "custom" | "dev";

export type ApiFieldType =
    "input" | "password" | "select" | "switch" | "inputNumber";

export type ApiParamType =
    | "select"
    | "input"
    | "textarea"
    | "inputNumber"
    | "switch"
    | "slider"
    | "speaker"
    | "soundPromptId"
    | "file"
    | "audio";

export type ApiCapabilityFunction =
    | "soundTts"
    | "soundClone"
    | "videoGen"
    | "textToVideo"
    | "imageToVideo"
    | "textToImage"
    | "imageToImage"
    | "asr";

/** ASR 识别结果，时间单位为毫秒 */
export type ApiAsrRecord = {
    start: number;
    end: number;
    text: string;
};

export type ApiRunOutput = string | { records: ApiAsrRecord[] };

export type ApiConfig = {
    provider: string;
    [key: string]: any;
};

export type ApiOptionValue = string | number;

export type ApiOptionDef = {
    value: ApiOptionValue;
    /** 已翻译的展示名（如厂商音色名），优先于 labelKey */
    label?: string;
    labelKey?: string;
};

export type ApiParamDef = {
    name: string;
    titleKey: string;
    type: ApiParamType;
    defaultValue?: any;
    placeholder?: string;
    tips?: string;
    required?: boolean;
    min?: number;
    max?: number;
    step?: number;
    sliderMarks?: any;
    options?: ApiOptionDef[];
    extensions?: string[];
    opt?: ("randomValue" | "seed")[];
    filterable?: boolean;
    allowCreate?: boolean;
    allowClear?: boolean;
};

export type ApiProviderFieldDef = {
    name: string;
    titleKey: string;
    type: ApiFieldType;
    /** 密钥字段：只写入加密存储，不进入 apiConfig */
    secret?: boolean;
    required?: boolean;
    defaultValue?: string | number | boolean;
    placeholderKey?: string;
    /** 字面量占位符（如示例 Base URL），placeholderKey 优先 */
    placeholder?: string;
    helpKey?: string;
    options?: ApiOptionDef[];
    advanced?: boolean;
};

/** 翻译后的字段，渲染层直接使用 */
export type ApiProviderField = {
    name: string;
    title: string;
    type: ApiFieldType;
    secret?: boolean;
    required?: boolean;
    defaultValue?: string | number | boolean;
    placeholder?: string;
    help?: string;
    options?: { value: ApiOptionValue; label: string }[];
    advanced?: boolean;
};

export type ApiVoiceOption = {
    value: string;
    label: string;
};

export type ApiTestResult = {
    ok: boolean;
    /** true: 真实调用了厂商接口并验证通过；false: 只做了结构校验 */
    verified: boolean;
    message: string;
    latency?: number;
    sampleUrl?: string;
};

export type ApiCallContext = {
    serverId: string;
    taskId: string;
    providerId: string;
    signal: AbortSignal;
    config: ApiConfig;
    secrets: Record<string, string>;
    media: typeof import("./media").Media;
    assets: typeof import("./assets").Assets;
    log: (event: string, data?: any) => void;
};

export type ApiCapabilityDef = {
    function: ApiCapabilityFunction;
    titleKey: string;
    params(config: ApiConfig): ApiParamDef[];
    /** 返回本地文件绝对路径，或 ASR 识别记录 */
    run(ctx: ApiCallContext, data: any): Promise<ApiRunOutput>;
    test?(ctx: ApiCallContext): Promise<ApiTestResult>;
    voices?(ctx: ApiCallContext): Promise<ApiVoiceOption[]>;
};

export type ApiProviderDefinition = {
    id: string;
    titleKey: string;
    descriptionKey: string;
    group: ApiProviderGroup;
    docsUrl: string;
    accent?: string;
    fields: ApiProviderFieldDef[];
    /** Optional dynamic fields (e.g. options read from a local config file). */
    fieldsFor?: () => ApiProviderFieldDef[];
    capabilities: ApiCapabilityDef[];
    /**
     * Optional per-config capability list. Used by catalog providers
     * (e.g. routerplus) where the selectable endpoint decides which family
     * the record supports.
     */
    capabilitiesFor?: (config: ApiConfig) => ApiCapabilityDef[];
    devOnly?: boolean;
};

/** 传给渲染层的 manifest（已完成翻译） */
export type ApiProviderManifest = {
    id: string;
    title: string;
    description: string;
    group: ApiProviderGroup;
    docsUrl: string;
    accent?: string;
    fields: ApiProviderField[];
    capabilities: { function: ApiCapabilityFunction; title: string }[];
    devOnly?: boolean;
};

export type ApiFunctionDef = {
    title?: string;
    content?: string;
    param?: any[];
};
