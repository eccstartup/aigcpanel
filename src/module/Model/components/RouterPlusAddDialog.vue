<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { i18n } from "../../../lang";
import { Dialog } from "../../../lib/dialog";
import { listRouterPlusChatProviders } from "../../../lib/routerplusConnection";
import { useModelStore } from "../store/model";

/**
 * Add a text model backed by the bundled routerplus catalog.
 * routerplus resolves the provider/endpoint URL + protocol; models are stored
 * in the same model store as the built-in OpenAI-compatible providers.
 */
const emit = defineEmits<{ (e: "added", providerId: string): void }>();
const modelStore = useModelStore();
const visible = ref(false);
const submitting = ref(false);
const providerId = ref("");
const endpointId = ref("");
const modelId = ref("");
const apiKey = ref("");
const params = ref<Record<string, string>>({});

const language = computed<"zh" | "en">(() =>
    String(i18n.global.locale.value || "zh-CN").startsWith("en") ? "en" : "zh",
);
const providers = computed(() => listRouterPlusChatProviders(language.value));
const provider = computed(
    () => providers.value.find((p) => p.id === providerId.value) || null,
);
const endpoints = computed(() => provider.value?.endpoints || []);
const endpoint = computed(
    () => endpoints.value.find((e) => e.id === endpointId.value) || null,
);

const resetParams = () => {
    const next: Record<string, string> = {};
    for (const p of provider.value?.urlParams || []) {
        next[p.id] = "";
    }
    params.value = next;
};

watch(providerId, () => {
    endpointId.value = endpoints.value[0]?.id || "";
    resetParams();
});
watch(endpointId, () => {
    modelId.value = endpoint.value?.exampleModels?.[0] || "";
});

const show = () => {
    visible.value = true;
    submitting.value = false;
    providerId.value = providers.value[0]?.id || "";
    endpointId.value = provider.value?.endpoints[0]?.id || "";
    modelId.value = endpoint.value?.exampleModels?.[0] || "";
    apiKey.value = "";
    resetParams();
};

const selectModel = (value: string) => {
    modelId.value = value;
};

const doSubmit = async () => {
    if (!provider.value || !endpoint.value) {
        Dialog.tipError(i18n.global.t("routerplus.selectEndpoint"));
        return;
    }
    if (!modelId.value.trim()) {
        Dialog.tipError(i18n.global.t("routerplus.modelRequired"));
        return;
    }
    if (!apiKey.value.trim()) {
        Dialog.tipError(i18n.global.t("routerplus.apiKeyRequired"));
        return;
    }
    for (const p of provider.value.urlParams) {
        if (!String(params.value[p.id] || "").trim()) {
            Dialog.tipError(
                i18n.global.t("routerplus.paramRequired", { name: p.label }),
            );
            return;
        }
    }
    submitting.value = true;
    try {
        const cleanParams: Record<string, string> = {};
        for (const p of provider.value.urlParams) {
            const v = String(params.value[p.id] || "").trim();
            if (v) cleanParams[p.id] = v;
        }
        const id = await modelStore.addRouterplus({
            providerId: provider.value.id,
            endpointId: endpoint.value.id,
            modelId: modelId.value.trim(),
            apiKey: apiKey.value.trim(),
            params: cleanParams,
            providerTitle: provider.value.title,
            sites: {
                official: provider.value.homepage || "",
                docs: provider.value.docsUrl || "",
                models: provider.value.apiKeyUrl || "",
            },
        });
        visible.value = false;
        Dialog.tipSuccess(i18n.global.t("routerplus.added"));
        emit("added", id);
    } catch (e: any) {
        Dialog.tipError(e?.message || i18n.global.t("routerplus.addFailed"));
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
            {{ $t("routerplus.addDesc") }}
        </div>
        <a-form
            :model="{ providerId, endpointId, modelId, apiKey, params }"
            layout="vertical"
        >
            <a-form-item :label="$t('routerplus.provider')" required>
                <a-select
                    v-model="providerId"
                    allow-search
                    :placeholder="$t('routerplus.providerPlaceholder')"
                >
                    <a-option v-for="p in providers" :key="p.id" :value="p.id">
                        {{ p.title }} ({{ p.id }})
                    </a-option>
                </a-select>
            </a-form-item>
            <a-form-item :label="$t('routerplus.endpoint')" required>
                <a-select
                    v-model="endpointId"
                    :placeholder="$t('routerplus.endpointPlaceholder')"
                >
                    <a-option v-for="e in endpoints" :key="e.id" :value="e.id">
                        {{ e.label }} ({{ e.id }} · {{ e.apiStyle }})
                    </a-option>
                </a-select>
                <div
                    v-if="endpoint?.description"
                    class="mt-1 text-xs text-gray-400"
                >
                    {{ endpoint.description }}
                </div>
            </a-form-item>
            <a-form-item :label="$t('routerplus.model')" required>
                <a-input
                    v-model="modelId"
                    :placeholder="$t('routerplus.modelPlaceholder')"
                    allow-clear
                />
                <div
                    v-if="endpoint?.exampleModels.length"
                    class="mt-1 flex flex-wrap gap-1 text-xs"
                >
                    <a-tag
                        v-for="m in endpoint.exampleModels.slice(0, 8)"
                        :key="m"
                        size="small"
                        class="cursor-pointer"
                        @click="selectModel(m)"
                    >
                        {{ m }}
                    </a-tag>
                </div>
            </a-form-item>
            <a-form-item :label="$t('routerplus.apiKey')" required>
                <a-input-password
                    v-model="apiKey"
                    :placeholder="$t('routerplus.apiKeyPlaceholder')"
                    allow-clear
                />
            </a-form-item>
            <a-form-item
                v-for="p in provider?.urlParams || []"
                :key="p.id"
                :label="`${p.label} (${p.id})`"
                required
            >
                <a-input
                    v-model="params[p.id]"
                    :placeholder="
                        p.placeholder || $t('routerplus.paramPlaceholder')
                    "
                    allow-clear
                />
            </a-form-item>
        </a-form>
        <div class="flex justify-end gap-2">
            <a-button @click="visible = false">
                {{ $t("common.cancel") }}
            </a-button>
            <a-button type="primary" :loading="submitting" @click="doSubmit">
                {{ $t("common.confirm") }}
            </a-button>
        </div>
    </a-modal>
</template>
