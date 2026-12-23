<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { t } from "../../../lang";
import { Dialog } from "../../../lib/dialog";
import { useModelStore } from "../store/model";

/**
 * Add a text model from the user's RouterPlus connection catalog
 * (~/.config/routerplus/config.json). The connection's API key stays in that
 * file and is read by the main process at call time.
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

const availableConnections = computed(() =>
    connections.value.filter((c) => c.chatSupported && !c.error),
);
const connection = computed(
    () => connections.value.find((c) => c.id === connectionId.value) || null,
);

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
            const current = connection.value;
            if (
                current &&
                !current.exampleModels.includes(modelId.value) &&
                !modelId.value
            ) {
                modelId.value = current.model || current.exampleModels[0] || "";
            }
        } else {
            error.value = res.msg || t("routerplus.readFailed");
        }
    } catch (e: any) {
        error.value = e?.message || t("routerplus.readFailed");
    } finally {
        loading.value = false;
    }
};

watch(connectionId, () => {
    const current = connection.value;
    if (!current) return;
    if (!current.exampleModels.includes(modelId.value)) {
        modelId.value = current.model || current.exampleModels[0] || "";
    }
});

const show = async () => {
    visible.value = true;
    submitting.value = false;
    connectionId.value = "";
    modelId.value = "";
    await reload();
};

const selectModel = (value: string) => {
    modelId.value = value;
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
                    <a-input
                        v-model="modelId"
                        :placeholder="$t('routerplus.modelPlaceholder')"
                        allow-clear
                    />
                    <div
                        v-if="connection?.exampleModels.length"
                        class="mt-1 flex flex-wrap gap-1 text-xs"
                    >
                        <a-tag
                            v-for="m in connection.exampleModels.slice(0, 8)"
                            :key="m"
                            size="small"
                            class="cursor-pointer"
                            @click="selectModel(m)"
                        >
                            {{ m }}
                        </a-tag>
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
