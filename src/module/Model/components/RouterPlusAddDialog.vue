<script setup lang="ts">
import { computed, ref } from "vue";
import { t } from "../../../lang";
import { Dialog } from "../../../lib/dialog";
import { useModelStore } from "../store/model";

/**
 * Add a text model from the user's RouterPlus connection catalog
 * (~/.config/routerplus/config.json). The connection's API key stays in that
 * file and is read by the main process at call time. The model list is loaded
 * through routerplus model discovery and falls back to example models.
 */
const emit = defineEmits<{ (e: "added", providerId: string): void }>();
const modelStore = useModelStore();

const visible = ref(false);
const loading = ref(false);
const submitting = ref(false);
const error = ref("");
const connections = ref<RouterPlusConnectionView[]>([]);
const configPath = ref("");
const connectionId = ref("");
const modelId = ref("");
const models = ref<{ id: string; displayName?: string | null }[]>([]);
const modelsLoading = ref(false);
const modelsSource = ref<"" | "remote" | "example">("");
const modelsWarning = ref("");
let modelsRequestSeq = 0;

const availableConnections = computed(() =>
    connections.value.filter((c) => c.chatSupported && !c.error),
);
const connection = computed(
    () => connections.value.find((c) => c.id === connectionId.value) || null,
);
const modelOptions = computed(() =>
    models.value.map((m) => ({
        value: m.id,
        label: m.displayName ? `${m.id} — ${m.displayName}` : m.id,
    })),
);

const loadModels = async () => {
    const current = connection.value;
    const seq = ++modelsRequestSeq;
    models.value = [];
    modelsSource.value = "";
    modelsWarning.value = "";
    if (!current) {
        modelsLoading.value = false;
        modelId.value = "";
        return;
    }
    modelsLoading.value = true;
    try {
        const res = await window.$mapi.server.routerplusModels(current.id);
        if (seq !== modelsRequestSeq) return;
        if (res.code === 0 && res.data) {
            models.value = res.data.models || [];
            modelsSource.value = res.data.source || "";
            modelsWarning.value = res.data.warning || "";
        } else {
            modelsWarning.value = res.msg || t("routerplus.readFailed");
            models.value = (current.exampleModels || []).map((id) => ({ id }));
            modelsSource.value = "example";
        }
        const options = models.value;
        const has = (id: string) => options.some((m) => m.id === id);
        if (!modelId.value || !has(modelId.value)) {
            const preferred = current.model;
            modelId.value =
                preferred && has(preferred)
                    ? preferred
                    : options[0]?.id || preferred || "";
        }
    } catch (e: any) {
        if (seq !== modelsRequestSeq) return;
        modelsWarning.value = e?.message || t("routerplus.readFailed");
        models.value = (current.exampleModels || []).map((id) => ({ id }));
        modelsSource.value = "example";
        if (!modelId.value) {
            modelId.value =
                current.model || (current.exampleModels || [])[0] || "";
        }
    } finally {
        if (seq === modelsRequestSeq) modelsLoading.value = false;
    }
};

const reload = async () => {
    loading.value = true;
    error.value = "";
    try {
        const res = await window.$mapi.server.routerplusConnections();
        if (res.code === 0 && res.data) {
            configPath.value = res.data.path;
            connections.value = res.data.connections || [];
            const list = availableConnections.value;
            if (!list.some((c) => c.id === connectionId.value)) {
                connectionId.value = list[0]?.id || "";
            }
        } else {
            error.value = res.msg || t("routerplus.readFailed");
        }
    } catch (e: any) {
        error.value = e?.message || t("routerplus.readFailed");
    } finally {
        loading.value = false;
    }
    await loadModels();
};

const show = async () => {
    visible.value = true;
    submitting.value = false;
    connectionId.value = "";
    modelId.value = "";
    await reload();
};

const onConnectionChange = async () => {
    modelId.value = "";
    await loadModels();
};

const doSubmit = async () => {
    if (!connection.value) {
        Dialog.tipError(t("routerplus.selectConnection"));
        return;
    }
    if (!modelId.value.trim()) {
        Dialog.tipError(t("routerplus.modelRequired"));
        return;
    }
    submitting.value = true;
    try {
        const id = await modelStore.addRouterplus({
            connectionId: connection.value.id,
            modelId: modelId.value.trim(),
            providerTitle: connection.value.label || connection.value.id,
            providerId: connection.value.providerId,
            endpointId: connection.value.endpointId,
            url: connection.value.url,
        });
        visible.value = false;
        Dialog.tipSuccess(t("routerplus.added"));
        emit("added", id);
    } catch (e: any) {
        Dialog.tipError(e?.message || t("routerplus.addFailed"));
    } finally {
        submitting.value = false;
    }
};

defineExpose({ show });
</script>

<template>
    <a-modal
        v-model:visible="visible"
        width="42rem"
        :footer="false"
        :esc-to-close="true"
        title-align="start"
    >
        <template #title>
            {{ $t("routerplus.addTitle") }}
        </template>
        <div class="mb-3 text-xs text-gray-500">
            {{ $t("routerplus.addDescFromConfig") }}
        </div>
        <div
            v-if="configPath"
            class="mb-3 break-all rounded bg-gray-50 px-2 py-1 font-mono text-xs text-gray-500 dark:bg-gray-800"
        >
            {{ configPath }}
        </div>
        <div v-if="loading" class="py-10 text-center text-gray-400">
            {{ $t("common.loadingDots") }}
        </div>
        <template v-else>
            <div
                v-if="error"
                class="mb-4 flex items-start justify-between gap-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-500/10 dark:text-red-300"
            >
                <span class="break-all">{{ error }}</span>
                <a-button size="mini" @click="reload">
                    {{ $t("routerplus.reload") }}
                </a-button>
            </div>
            <a-empty
                v-if="!availableConnections.length && !error"
                :description="$t('routerplus.noChatConnection')"
            >
                <a-button size="small" @click="reload">
                    {{ $t("routerplus.reload") }}
                </a-button>
            </a-empty>
            <a-form
                v-else-if="availableConnections.length"
                :model="{ connectionId, modelId }"
                layout="vertical"
            >
                <a-form-item :label="$t('routerplus.connection')" required>
                    <a-select
                        v-model="connectionId"
                        :placeholder="$t('routerplus.connectionPlaceholder')"
                        @change="onConnectionChange"
                    >
                        <a-option
                            v-for="c in availableConnections"
                            :key="c.id"
                            :value="c.id"
                        >
                            {{ c.label }} ({{ c.id }} · {{ c.providerId }} ·
                            {{ c.apiStyle }})
                        </a-option>
                    </a-select>
                    <div v-if="connection" class="mt-1 text-xs text-gray-400">
                        {{ $t("routerplus.connectionInfo") }}:
                        {{ connection.providerId }} /
                        {{ connection.endpointId }}
                        <span v-if="connection.url">
                            · {{ connection.url }}
                        </span>
                    </div>
                </a-form-item>
                <a-form-item :label="$t('routerplus.model')" required>
                    <a-select
                        v-model="modelId"
                        :options="modelOptions"
                        :loading="modelsLoading"
                        allow-search
                        allow-create
                        filterable
                        :placeholder="$t('routerplus.modelPlaceholder')"
                    />
                    <div
                        class="mt-1 flex items-center gap-2 text-xs text-gray-400"
                    >
                        <span v-if="modelsLoading">
                            {{ $t("routerplus.loadingModels") }}
                        </span>
                        <span v-else-if="modelsSource === 'remote'">
                            {{
                                $t("routerplus.modelsLoaded", {
                                    count: models.length,
                                })
                            }}
                        </span>
                        <span v-else-if="modelsSource === 'example'">
                            {{
                                $t("routerplus.modelsFromExample", {
                                    count: models.length,
                                })
                            }}
                        </span>
                        <a-button
                            size="mini"
                            type="text"
                            :loading="modelsLoading"
                            @click="loadModels"
                        >
                            {{ $t("routerplus.refreshModels") }}
                        </a-button>
                    </div>
                    <div
                        v-if="modelsWarning"
                        class="mt-1 break-all text-xs text-amber-600"
                    >
                        {{ modelsWarning }}
                    </div>
                </a-form-item>
                <div class="text-xs text-gray-400">
                    {{ $t("routerplus.apiKeyFromConfig") }}
                </div>
            </a-form>
            <div class="mt-4 flex justify-end gap-2">
                <a-button @click="visible = false">
                    {{ $t("common.cancel") }}
                </a-button>
                <a-button
                    type="primary"
                    :loading="submitting"
                    :disabled="!availableConnections.length"
                    @click="doSubmit"
                >
                    {{ $t("common.confirm") }}
                </a-button>
            </div>
        </template>
    </a-modal>
</template>
