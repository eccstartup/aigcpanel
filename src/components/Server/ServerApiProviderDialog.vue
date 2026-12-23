<script setup lang="ts">
import { computed, ref } from "vue";
import { t } from "../../lang";
import { Dialog } from "../../lib/dialog";
import { StringUtil } from "../../lib/util";
import { useServerStore } from "../../store/modules/server";
import { EnumServerType, ServerRecord } from "../../types/Server";

/**
 * 云厂商接入对话框：厂商画廊 → 配置（字段由主进程 manifest 动态渲染）。
 *
 * 密钥输入只单向提交给主进程加密存储，编辑时留空表示沿用已保存的密钥；
 * 保存完成后写一条 type=api 的 ServerRecord，后续完全复用现有任务调用链。
 */

const props = defineProps<{
    record?: ServerRecord;
}>();

const emit = defineEmits({
    update: () => true,
});

const serverStore = useServerStore();

const visible = ref(false);
const loading = ref(false);
const saving = ref(false);
const testing = ref(false);
const step = ref<"gallery" | "config">("gallery");
const manifests = ref<ApiProviderManifestView[]>([]);
const search = ref("");
const funcFilter = ref("");
const showAll = ref(false);
const selectedId = ref("");
const editRecord = ref<ServerRecord | null>(null);
const displayName = ref("");
const form = ref<Record<string, any>>({});
const secretInputs = ref<Record<string, string>>({});
const secretStatus = ref<Record<string, boolean>>({});
const secretSecure = ref(true);
const testResult = ref<ApiTestResultView | null>(null);
const testError = ref("");
const advancedKeys = ref<string[]>([]);

const provider = computed(() => {
    return manifests.value.find((item) => item.id === selectedId.value) || null;
});

const basicFields = computed(() =>
    (provider.value?.fields || []).filter((field) => !field.advanced),
);

const advancedFields = computed(() =>
    (provider.value?.fields || []).filter((field) => field.advanced),
);

const funcCapabilityLabel = computed(() => {
    for (const item of manifests.value) {
        const capability = item.capabilities.find(
            (one) => one.function === funcFilter.value,
        );
        if (capability) {
            return capability.title;
        }
    }
    return funcFilter.value;
});

const matchesFilter = (item: ApiProviderManifestView) => {
    const keyword = search.value.trim().toLowerCase();
    if (keyword) {
        const haystack = [
            item.title,
            item.description,
            item.id,
            ...item.capabilities.map((one) => one.title),
        ]
            .join(" ")
            .toLowerCase();
        if (!haystack.includes(keyword)) {
            return false;
        }
    }
    if (funcFilter.value && !showAll.value) {
        if (
            !item.capabilities.some((one) => one.function === funcFilter.value)
        ) {
            return false;
        }
    }
    return true;
};

const groups = computed(() => {
    const definitions = [
        { key: "cn", label: t("apiProvider.groupCn") },
        { key: "global", label: t("apiProvider.groupGlobal") },
        { key: "custom", label: t("apiProvider.groupCustom") },
        { key: "dev", label: t("apiProvider.groupDev") },
    ];
    return definitions
        .map((group) => ({
            ...group,
            items: manifests.value.filter(
                (item) => item.group === group.key && matchesFilter(item),
            ),
        }))
        .filter((group) => group.items.length > 0);
});

const configuredCount = (item: ApiProviderManifestView) => {
    return serverStore.records.filter(
        (record) =>
            record.type === EnumServerType.API &&
            record.apiConfig?.provider === item.id,
    ).length;
};

const openDocs = (url: string) => {
    if (!url) {
        return;
    }
    window.$mapi.app.openExternal(url).then();
};

const isEdit = computed(() => !!editRecord.value);

const title = computed(() => {
    if (isEdit.value) {
        return t("apiProvider.editTitle");
    }
    if (step.value === "config" && provider.value) {
        return t("apiProvider.configTitle", { name: provider.value.title });
    }
    return t("apiProvider.addTitle");
});

const resetTest = () => {
    testResult.value = null;
    testError.value = "";
};

const applyDefaults = (item: ApiProviderManifestView) => {
    const values: Record<string, any> = {};
    const secrets: Record<string, string> = {};
    for (const field of item.fields) {
        if (field.secret) {
            secrets[field.name] = "";
        } else if (field.defaultValue !== undefined) {
            values[field.name] = field.defaultValue;
        }
    }
    form.value = values;
    secretInputs.value = secrets;
    secretStatus.value = {};
    advancedKeys.value = [];
};

const loadSecretStatus = async (
    serverId: string,
    item: ApiProviderManifestView,
) => {
    const fields = item.fields
        .filter((field) => field.secret)
        .map((field) => field.name);
    if (!serverId || !fields.length) {
        secretStatus.value = {};
        return;
    }
    const res = await window.$mapi.server.apiSecretStatus(serverId, fields);
    if (res.code === 0 && res.data) {
        secretStatus.value = res.data.status || {};
        secretSecure.value = res.data.secure !== false;
    }
};

const pick = (item: ApiProviderManifestView) => {
    selectedId.value = item.id;
    editRecord.value = null;
    displayName.value = item.title;
    applyDefaults(item);
    resetTest();
    step.value = "config";
};

const openConfig = async (record: ServerRecord) => {
    const providerId = record.apiConfig?.provider || "";
    const item = manifests.value.find((one) => one.id === providerId);
    if (!item) {
        Dialog.tipError(t("apiProvider.loadFailed"));
        return;
    }
    selectedId.value = item.id;
    editRecord.value = record;
    displayName.value = record.title || item.title;
    const values: Record<string, any> = {};
    const secrets: Record<string, string> = {};
    for (const field of item.fields) {
        if (field.secret) {
            secrets[field.name] = "";
        } else {
            const value = record.apiConfig?.[field.name];
            values[field.name] =
                value === undefined ? field.defaultValue : value;
        }
    }
    form.value = values;
    secretInputs.value = secrets;
    secretStatus.value = {};
    resetTest();
    advancedKeys.value = [];
    step.value = "config";
    await loadSecretStatus(record.localPath || record.key, item);
};

const backToGallery = () => {
    editRecord.value = null;
    selectedId.value = "";
    resetTest();
    step.value = "gallery";
};

const serverIdOf = () => {
    return (
        editRecord.value?.localPath ||
        `api-${selectedId.value}-${StringUtil.random(10)}`
    );
};

const buildConfig = () => {
    const item = provider.value;
    if (!item) {
        return {};
    }
    const config: Record<string, any> = { provider: item.id };
    for (const field of item.fields) {
        if (field.secret) {
            continue;
        }
        const value = form.value[field.name];
        if (value !== undefined && value !== "") {
            config[field.name] = value;
        } else if (field.defaultValue !== undefined) {
            config[field.name] = field.defaultValue;
        }
    }
    return config;
};

const buildSecrets = () => {
    const secrets: Record<string, string> = {};
    for (const field of provider.value?.fields || []) {
        if (!field.secret) {
            continue;
        }
        const value = String(secretInputs.value[field.name] || "").trim();
        if (value) {
            secrets[field.name] = value;
        }
    }
    return secrets;
};

const canUseSecret = (field: ApiProviderFieldView) => {
    return (
        !!String(secretInputs.value[field.name] || "").trim() ||
        !!secretStatus.value[field.name]
    );
};

const validate = () => {
    if (!provider.value) {
        return false;
    }
    if (!displayName.value.trim()) {
        Dialog.tipError(t("apiProvider.displayNameRequired"));
        return false;
    }
    for (const field of provider.value.fields) {
        if (!field.required) {
            continue;
        }
        if (field.secret) {
            if (!canUseSecret(field)) {
                Dialog.tipError(
                    t("apiProvider.secretRequired", { field: field.title }),
                );
                return false;
            }
            continue;
        }
        const value = form.value[field.name];
        if (value === undefined || value === null || value === "") {
            Dialog.tipError(t("apiProvider.requiredHint"));
            return false;
        }
    }
    return true;
};

const doTest = async () => {
    const item = provider.value;
    if (!item) {
        return;
    }
    if (!validate()) {
        return;
    }
    testing.value = true;
    resetTest();
    try {
        const res = await window.$mapi.server.apiProviderTest(
            item.id,
            buildConfig(),
            buildSecrets(),
            editRecord.value ? serverIdOf() : undefined,
        );
        if (res.code !== 0 || !res.data) {
            testError.value = res.msg || t("apiProvider.saveFailed");
            return;
        }
        testResult.value = res.data;
    } catch (e: any) {
        testError.value = e?.message || String(e);
    } finally {
        testing.value = false;
    }
};

const clearSecret = async (field: ApiProviderFieldView) => {
    if (!editRecord.value) {
        return;
    }
    const confirmed = await Dialog.confirmAction(
        t("apiProvider.clearSecret"),
        t("apiProvider.clearSecret"),
    );
    if (!confirmed) {
        return;
    }
    const res = await window.$mapi.server.apiSecretDelete(serverIdOf(), [
        field.name,
    ]);
    if (res.code !== 0) {
        Dialog.tipError(res.msg || t("apiProvider.saveFailed"));
        return;
    }
    secretStatus.value = { ...secretStatus.value, [field.name]: false };
    Dialog.tipSuccess(t("apiProvider.secretCleared"));
};

const doSave = async () => {
    const item = provider.value;
    if (!item || !validate()) {
        return;
    }
    saving.value = true;
    const serverId = serverIdOf();
    const secrets = buildSecrets();
    const config = buildConfig();
    const isNew = !editRecord.value;
    try {
        if (Object.keys(secrets).length) {
            const saved = await window.$mapi.server.apiSecretSave(
                serverId,
                secrets,
            );
            if (saved.code !== 0) {
                Dialog.tipError(saved.msg || t("apiProvider.saveFailed"));
                return;
            }
        }
        const funcRes = await window.$mapi.server.apiProviderFunctions(
            item.id,
            config,
        );
        if (funcRes.code !== 0 || !funcRes.data) {
            if (isNew && Object.keys(secrets).length) {
                await window.$mapi.server.apiSecretDelete(serverId);
            }
            Dialog.tipError(funcRes.msg || t("apiProvider.saveFailed"));
            return;
        }
        let functions = funcRes.data;
        // 编辑时先保留已有音色列表，刷新失败也不会丢
        if (editRecord.value?.apiConfig?.voices?.length) {
            config.voices = editRecord.value.apiConfig.voices;
        }
        // 音色列表按需拉取；失败不影响接入，之后调用时仍可用默认音色
        let voicesChanged = false;
        try {
            const voiceRes = await window.$mapi.server.apiProviderVoices(
                item.id,
                config,
                {},
                serverId,
            );
            if (
                voiceRes.code === 0 &&
                Array.isArray(voiceRes.data) &&
                voiceRes.data.length
            ) {
                config.voices = voiceRes.data;
                voicesChanged = true;
            }
        } catch (e) {
            // ignore
        }
        // 音色会进入 TTS 参数选项，拿到后重建一次 functions（任务页/CLI 都读它）
        if (voicesChanged) {
            try {
                const refreshed =
                    await window.$mapi.server.apiProviderFunctions(
                        item.id,
                        config,
                    );
                if (refreshed.code === 0 && refreshed.data) {
                    functions = refreshed.data;
                }
            } catch (e) {
                // ignore
            }
        }
        const name = editRecord.value?.name || serverId;
        if (isNew) {
            const record: ServerRecord = {
                key: serverStore.generateServerKey({
                    name,
                    version: "1.0.0",
                } as any),
                name,
                title: displayName.value.trim(),
                version: "1.0.0",
                type: EnumServerType.API,
                localPath: serverId,
                autoStart: true,
                functions: Object.keys(functions),
                apiConfig: config,
                config: {
                    type: "api",
                    name,
                    title: displayName.value.trim(),
                    version: "1.0.0",
                    content: "",
                    functions,
                },
                setting: {},
            };
            await serverStore.add(record);
        } else {
            const record = editRecord.value as ServerRecord;
            record.title = displayName.value.trim();
            record.apiConfig = config;
            record.functions = Object.keys(functions);
            record.config = {
                ...(record.config || {}),
                type: "api",
                functions,
            };
            await serverStore.sync();
        }
        visible.value = false;
        Dialog.tipSuccess(t("apiProvider.saved"));
        emit("update");
    } catch (e: any) {
        Dialog.tipError(e?.message || t("apiProvider.saveFailed"));
    } finally {
        saving.value = false;
    }
};

const show = async (option?: {
    func?: string;
    providerId?: string;
    record?: ServerRecord;
}) => {
    visible.value = true;
    step.value = "gallery";
    editRecord.value = null;
    selectedId.value = "";
    search.value = "";
    funcFilter.value = option?.func || "";
    showAll.value = false;
    resetTest();
    if (!manifests.value.length) {
        loading.value = true;
        try {
            const res = await window.$mapi.server.apiProviderList();
            if (res.code === 0 && res.data) {
                manifests.value = res.data;
            } else {
                Dialog.tipError(res.msg || t("apiProvider.loadFailed"));
            }
        } catch (e: any) {
            Dialog.tipError(e?.message || t("apiProvider.loadFailed"));
        } finally {
            loading.value = false;
        }
    }
    const record = option?.record || props.record;
    if (record) {
        await openConfig(record);
    } else if (option?.providerId) {
        const item = manifests.value.find(
            (one) => one.id === option.providerId,
        );
        if (item) {
            pick(item);
        }
    }
};

defineExpose({
    show,
    doTest,
    doSave,
    get provider() {
        return provider.value;
    },
    get form() {
        return form.value;
    },
    get secretInputs() {
        return secretInputs.value;
    },
});
</script>

<template>
    <a-modal
        v-model:visible="visible"
        width="56rem"
        :footer="false"
        :esc-to-close="true"
        title-align="start"
    >
        <template #title>
            <div class="flex items-center gap-2">
                <a-button
                    v-if="step === 'config' && !isEdit"
                    size="mini"
                    type="text"
                    @click="backToGallery"
                >
                    <template #icon>
                        <icon-left />
                    </template>
                </a-button>
                <span>{{ title }}</span>
            </div>
        </template>

        <div v-if="loading" class="py-10 text-center text-gray-400">
            {{ $t("common.loadingDots") }}
        </div>

        <!-- 厂商画廊 -->
        <div v-else-if="step === 'gallery'">
            <div class="mb-4 text-sm text-gray-500">
                {{ $t("apiProvider.addDesc") }}
            </div>
            <div class="mb-3 flex items-center gap-3">
                <a-input
                    v-model="search"
                    class="flex-1"
                    allow-clear
                    :placeholder="$t('apiProvider.gallerySearch')"
                >
                    <template #prefix>
                        <icon-search />
                    </template>
                </a-input>
                <a-checkbox v-if="funcFilter" v-model="showAll">
                    {{ $t("apiProvider.showAll") }}
                </a-checkbox>
            </div>
            <div
                v-if="funcFilter && !showAll"
                class="mb-3 text-xs text-gray-500"
            >
                {{
                    $t("apiProvider.onlyCapability", {
                        capability: funcCapabilityLabel,
                    })
                }}
            </div>
            <div class="max-h-[60vh] overflow-y-auto pr-1">
                <div v-for="group in groups" :key="group.key" class="mb-4">
                    <div
                        class="mb-2 text-xs font-medium uppercase tracking-wide text-gray-400"
                    >
                        {{ group.label }}
                    </div>
                    <div class="grid grid-cols-2 gap-3">
                        <button
                            v-for="item in group.items"
                            :key="item.id"
                            type="button"
                            class="surface-card group flex cursor-pointer flex-col gap-2 rounded-xl border border-gray-200 p-3 text-left transition hover:border-[var(--color-primary-light-4)] hover:shadow-sm dark:border-white/10"
                            @click="pick(item)"
                        >
                            <div class="flex items-center gap-2">
                                <span
                                    class="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg text-sm font-bold text-white"
                                    :style="{
                                        backgroundColor:
                                            item.accent || '#6366F1',
                                    }"
                                >
                                    {{ item.title.slice(0, 1) }}
                                </span>
                                <span
                                    class="min-w-0 flex-1 truncate text-sm font-medium text-gray-800 dark:text-gray-100"
                                >
                                    {{ item.title }}
                                </span>
                                <a-tag
                                    v-if="configuredCount(item)"
                                    size="small"
                                    color="arcoblue"
                                >
                                    {{
                                        $t("apiProvider.configuredCount", {
                                            count: configuredCount(item),
                                        })
                                    }}
                                </a-tag>
                            </div>
                            <div class="line-clamp-2 text-xs text-gray-500">
                                {{ item.description }}
                            </div>
                            <div class="flex flex-wrap gap-1">
                                <a-tag
                                    v-for="capability in item.capabilities"
                                    :key="capability.function"
                                    size="small"
                                >
                                    {{ capability.title }}
                                </a-tag>
                            </div>
                            <div
                                v-if="item.docsUrl"
                                class="flex items-center gap-1 text-xs text-[var(--color-primary)] opacity-70 hover:opacity-100"
                                @click.stop="openDocs(item.docsUrl)"
                            >
                                <icon-link />
                                {{ $t("apiProvider.docs") }}
                            </div>
                        </button>
                    </div>
                </div>
                <div
                    v-if="!groups.length"
                    class="py-10 text-center text-sm text-gray-400"
                >
                    {{ $t("apiProvider.noMatch") }}
                </div>
            </div>
        </div>

        <!-- 厂商配置 -->
        <div v-else-if="provider" class="max-h-[70vh] overflow-y-auto pr-1">
            <div class="mb-4 flex items-start gap-3">
                <span
                    class="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg text-base font-bold text-white"
                    :style="{
                        backgroundColor: provider.accent || '#6366F1',
                    }"
                >
                    {{ provider.title.slice(0, 1) }}
                </span>
                <div class="min-w-0 flex-1">
                    <div class="text-base font-medium">
                        {{ provider.title }}
                    </div>
                    <div class="text-xs text-gray-500">
                        {{ provider.description }}
                    </div>
                </div>
                <a-button
                    v-if="provider.docsUrl"
                    size="small"
                    type="text"
                    @click="openDocs(provider.docsUrl)"
                >
                    <template #icon>
                        <icon-link />
                    </template>
                    {{ $t("apiProvider.docs") }}
                </a-button>
            </div>

            <div
                v-if="!secretSecure"
                class="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700 dark:bg-amber-500/10 dark:text-amber-300"
            >
                {{ $t("apiProvider.insecure") }}
            </div>

            <a-form :model="form" layout="vertical">
                <a-form-item :label="$t('apiProvider.displayName')" required>
                    <a-input
                        v-model="displayName"
                        :placeholder="$t('apiProvider.displayNamePlaceholder')"
                        allow-clear
                    />
                </a-form-item>

                <a-form-item
                    v-for="field in basicFields"
                    :key="field.name"
                    :label="field.title"
                    :required="field.required"
                >
                    <a-input-password
                        v-if="field.type === 'password' || field.secret"
                        v-model="secretInputs[field.name]"
                        :placeholder="
                            secretStatus[field.name]
                                ? $t('apiProvider.secretSaved')
                                : field.placeholder
                        "
                        allow-clear
                    />
                    <a-select
                        v-else-if="field.type === 'select'"
                        v-model="form[field.name]"
                        :options="field.options || []"
                        :allow-search="(field.options || []).length > 12"
                    />
                    <a-switch
                        v-else-if="field.type === 'switch'"
                        v-model="form[field.name]"
                    />
                    <a-input-number
                        v-else-if="field.type === 'inputNumber'"
                        v-model="form[field.name]"
                        class="w-full"
                    />
                    <a-input
                        v-else
                        v-model="form[field.name]"
                        :placeholder="field.placeholder"
                        allow-clear
                    />
                    <div v-if="field.help" class="mt-1 text-xs text-gray-400">
                        {{ field.help }}
                    </div>
                    <div
                        v-if="
                            field.secret &&
                            editRecord &&
                            secretStatus[field.name]
                        "
                        class="mt-1 text-xs"
                    >
                        <a-link @click="clearSecret(field)">
                            {{ $t("apiProvider.clearSecret") }}
                        </a-link>
                    </div>
                </a-form-item>

                <a-collapse
                    v-if="advancedFields.length"
                    v-model:active-key="advancedKeys"
                    :bordered="false"
                    class="mb-4"
                >
                    <a-collapse-item
                        key="advanced"
                        :header="$t('apiProvider.advanced')"
                    >
                        <a-form-item
                            v-for="field in advancedFields"
                            :key="field.name"
                            :label="field.title"
                            :required="field.required"
                        >
                            <a-input-password
                                v-if="field.type === 'password' || field.secret"
                                v-model="secretInputs[field.name]"
                                :placeholder="
                                    secretStatus[field.name]
                                        ? $t('apiProvider.secretSaved')
                                        : field.placeholder
                                "
                                allow-clear
                            />
                            <a-select
                                v-else-if="field.type === 'select'"
                                v-model="form[field.name]"
                                :options="field.options || []"
                                :allow-search="
                                    (field.options || []).length > 12
                                "
                            />
                            <a-switch
                                v-else-if="field.type === 'switch'"
                                v-model="form[field.name]"
                            />
                            <a-input-number
                                v-else-if="field.type === 'inputNumber'"
                                v-model="form[field.name]"
                                class="w-full"
                            />
                            <a-input
                                v-else
                                v-model="form[field.name]"
                                :placeholder="field.placeholder"
                                allow-clear
                            />
                            <div
                                v-if="field.help"
                                class="mt-1 text-xs text-gray-400"
                            >
                                {{ field.help }}
                            </div>
                        </a-form-item>
                    </a-collapse-item>
                </a-collapse>
            </a-form>

            <div
                v-if="testResult"
                class="mb-4 rounded-lg bg-gray-50 p-3 dark:bg-white/5"
            >
                <div class="flex items-center gap-2 text-sm">
                    <icon-check-circle
                        v-if="testResult.ok"
                        class="text-green-600"
                    />
                    <icon-exclamation-circle v-else class="text-red-600" />
                    <span>{{ testResult.message }}</span>
                    <span
                        v-if="testResult.latency !== undefined"
                        class="text-xs text-gray-400"
                    >
                        {{
                            $t("apiProvider.testLatency", {
                                ms: testResult.latency,
                            })
                        }}
                    </span>
                </div>
                <div
                    v-if="testResult.ok && !testResult.verified"
                    class="mt-1 text-xs text-amber-600"
                >
                    {{ $t("apiProvider.testStructural") }}
                </div>
                <audio
                    v-if="testResult.sampleUrl"
                    controls
                    preload="none"
                    class="mt-2 w-full"
                    :src="'file://' + testResult.sampleUrl"
                ></audio>
            </div>
            <div
                v-else-if="testError"
                class="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-600 dark:bg-red-500/10 dark:text-red-300"
            >
                {{ testError }}
            </div>

            <div class="mt-2 flex items-center justify-between">
                <div class="text-xs text-gray-400">
                    {{ $t("apiProvider.secretHelp") }}
                </div>
                <div class="flex gap-2">
                    <a-button :disabled="saving" @click="visible = false">
                        {{ $t("common.cancel") }}
                    </a-button>
                    <a-button :loading="testing" @click="doTest">
                        {{ $t("apiProvider.test") }}
                    </a-button>
                    <a-button type="primary" :loading="saving" @click="doSave">
                        {{ $t("apiProvider.save") }}
                    </a-button>
                </div>
            </div>
        </div>
    </a-modal>
</template>
