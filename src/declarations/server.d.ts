declare type ServerCallFunctionData = {
    id: string;
    result: {
        [key: string]: any;
    };
    [key: string]: any;
};
declare type ServerCallFunctionOption = {
    taskIdResultKey?: string;
    [key: string]: any;
};
declare type ServerCallFunctionResultData = {
    type: "success" | "retry";
    start: number;
    end: number;
    data: {
        [key: string]: any;
    };
    [key: string]: any;
};
declare type ServerCallFunctionResult = {
    code: number;
    msg: string;
    data: ServerCallFunctionResultData;
};

declare type ApiProviderFieldView = {
    name: string;
    title: string;
    type: "input" | "password" | "select" | "switch" | "inputNumber";
    secret?: boolean;
    required?: boolean;
    defaultValue?: string | number | boolean;
    placeholder?: string;
    help?: string;
    options?: { value: string | number; label: string }[];
    advanced?: boolean;
};

declare type ApiProviderCapabilityView = {
    function: string;
    title: string;
};

declare type ApiProviderManifestView = {
    id: string;
    title: string;
    description: string;
    group: "cn" | "global" | "custom" | "dev";
    docsUrl: string;
    accent?: string;
    fields: ApiProviderFieldView[];
    capabilities: ApiProviderCapabilityView[];
    devOnly?: boolean;
};

declare type ApiTestResultView = {
    ok: boolean;
    verified: boolean;
    message: string;
    latency?: number;
    sampleUrl?: string;
};

declare type ApiVoiceOptionView = {
    value: string;
    label: string;
};

declare type ApiSecretStatusView = {
    status: Record<string, boolean>;
    secure: boolean;
};

declare type RouterPlusConnectionView = {
    id: string;
    label: string;
    providerId: string;
    endpointId: string;
    family: string;
    transport: string;
    protocol: string;
    apiStyle: string;
    chatSupported: boolean;
    aigcFunction: string | null;
    model: string;
    exampleModels: string[];
    hasApiKey: boolean;
    url: string;
    params: Record<string, string>;
    adapter: string | null;
    error?: string;
};
