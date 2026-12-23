import { ipcRenderer } from "electron";
import { ServerInfo } from "./type";

const listGpus = async () => {
    return ipcRenderer.invoke("server:listGpus");
};

const runningServerCount = async (count: number | null) => {
    return ipcRenderer.invoke("server:runningServerCount", count);
};

const isSupport = async (serverInfo: ServerInfo) => {
    return ipcRenderer.invoke("server:isSupport", serverInfo);
};

const start = async (serverInfo: ServerInfo) => {
    return ipcRenderer.invoke("server:start", serverInfo);
};

const prepare = async (serverInfo: ServerInfo) => {
    return ipcRenderer.invoke("server:prepare", serverInfo);
};

const prepareStatus = async (serverInfo: ServerInfo) => {
    return ipcRenderer.invoke("server:prepareStatus", serverInfo);
};

const pausePrepare = async (serverInfo: ServerInfo) => {
    return ipcRenderer.invoke("server:pausePrepare", serverInfo);
};

const ping = async (serverInfo: ServerInfo) => {
    return ipcRenderer.invoke("server:ping", serverInfo);
};

const stop = async (serverInfo: ServerInfo) => {
    return ipcRenderer.invoke("server:stop", serverInfo);
};

const cancel = async (serverInfo: ServerInfo, taskId?: string) => {
    return ipcRenderer.invoke("server:cancel", serverInfo, taskId);
};

const submitOfflineAuth = async (serverInfo: ServerInfo, token: string) => {
    return ipcRenderer.invoke("server:submitOfflineAuth", serverInfo, token);
};

const cancelOfflineAuth = async (serverInfo: ServerInfo) => {
    return ipcRenderer.invoke("server:cancelOfflineAuth", serverInfo);
};

const offlineAuthToken = async (serverInfo: ServerInfo) => {
    return ipcRenderer.invoke("server:offlineAuthToken", serverInfo);
};

const offlineAuthInfo = async (serverInfo: ServerInfo) => {
    return ipcRenderer.invoke("server:offlineAuthInfo", serverInfo);
};

const saveOfflineAuth = async (serverInfo: ServerInfo, token: string) => {
    return ipcRenderer.invoke("server:saveOfflineAuth", serverInfo, token);
};

const revokeOfflineAuth = async (serverInfo: ServerInfo) => {
    return ipcRenderer.invoke("server:revokeOfflineAuth", serverInfo);
};

const deletes = async (serverInfo: ServerInfo) => {
    return ipcRenderer.invoke("server:deletes", serverInfo);
};

const config = async (serverInfo: ServerInfo) => {
    return ipcRenderer.invoke("server:config", serverInfo);
};

const apiProviderList = async () => {
    return ipcRenderer.invoke("server:apiProviderList");
};

const apiProviderFunctions = async (providerId: string, config: any) => {
    return ipcRenderer.invoke(
        "server:apiProviderFunctions",
        providerId,
        config,
    );
};

const apiProviderTest = async (
    providerId: string,
    config: any,
    secrets: Record<string, string>,
    serverId?: string,
) => {
    return ipcRenderer.invoke(
        "server:apiProviderTest",
        providerId,
        config,
        secrets,
        serverId,
    );
};

const apiProviderVoices = async (
    providerId: string,
    config: any,
    secrets: Record<string, string>,
    serverId?: string,
) => {
    return ipcRenderer.invoke(
        "server:apiProviderVoices",
        providerId,
        config,
        secrets,
        serverId,
    );
};

const apiSecretStatus = async (serverId: string, fields: string[]) => {
    return ipcRenderer.invoke("server:apiSecretStatus", serverId, fields);
};

const apiSecretSave = async (
    serverId: string,
    secrets: Record<string, string>,
) => {
    return ipcRenderer.invoke("server:apiSecretSave", serverId, secrets);
};

const apiSecretDelete = async (serverId: string, fields?: string[]) => {
    return ipcRenderer.invoke("server:apiSecretDelete", serverId, fields);
};

const callFunction = async (
    serverInfo: ServerInfo,
    method: string,
    data: any,
    option: any,
) => {
    return ipcRenderer.invoke(
        "server:callFunction",
        serverInfo,
        method,
        data,
        option,
    );
};

const callFunctionWithException = async (
    serverInfo: ServerInfo,
    method: string,
    data: any,
    option: any,
) => {
    try {
        return await ipcRenderer.invoke(
            "server:callFunction",
            serverInfo,
            method,
            data,
            option,
        );
    } catch (e) {
        return {
            code: -1,
            msg: e + "",
        };
    }
};

const routerplusConnections = async () => {
    return ipcRenderer.invoke("server:routerplusConnections");
};

const routerplusModels = async (connectionId: string) => {
    return ipcRenderer.invoke("server:routerplusModels", connectionId);
};

const routerplusChat = async (input: {
    connectionId: string;
    modelId: string;
    prompt: string;
    systemPrompt?: string | null;
    extra?: Record<string, any> | null;
}) => {
    return ipcRenderer.invoke("server:routerplusChat", input);
};

export default {
    listGpus,
    runningServerCount,
    isSupport,
    start,
    prepare,
    prepareStatus,
    pausePrepare,
    ping,
    stop,
    cancel,
    submitOfflineAuth,
    cancelOfflineAuth,
    offlineAuthToken,
    offlineAuthInfo,
    saveOfflineAuth,
    revokeOfflineAuth,
    deletes,
    config,
    apiProviderList,
    apiProviderFunctions,
    apiProviderTest,
    apiProviderVoices,
    routerplusConnections,
    routerplusChat,
    routerplusModels,
    apiSecretStatus,
    apiSecretSave,
    apiSecretDelete,
    callFunction,
    callFunctionWithException,
};
