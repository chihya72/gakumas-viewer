<script setup lang="ts">
import { ref, watch, onDeactivated } from 'vue'
import { NModal, NInput, NButton, useNotification } from 'naive-ui'
import { store } from '../../store'
import {
  fetchNameDict,
  nameValue,
  readNames,
  saveName,
} from '../../helper/workflow'

const props = defineProps<{ editable: boolean }>()
const emit = defineEmits<{
  (event: 'loaded', names: Record<string, string>): void
}>()
const notification = useNotification()
const visible = ref(false)
const saving = ref(false)
const key = ref('')
const previous = ref<string>()
const draft = ref('')
const error = ref('')
let names: Record<string, string> = {}
let version = 0

watch(
  [() => store.octokitWrapper, () => store.sourceUrl],
  async ([wrapper]) => {
    visible.value = false
    const request = ++version
    let data
    try {
      data = wrapper ? (await readNames(wrapper)).names : await fetchNameDict()
    } catch {
      data = await fetchNameDict()
      if (request === version)
        notification.warning({
          title: '未能读取最新人名词典，暂用备用数据',
          duration: 4000,
        })
    }
    if (request !== version) return
    names = data
    emit('loaded', names)
  },
  { immediate: true }
)

onDeactivated(() => {
  visible.value = false
})
watch(
  () => props.editable,
  (enabled) => {
    if (!enabled) visible.value = false
  }
)

function open(name: string) {
  if (!props.editable || saving.value) return
  key.value = name
  previous.value = nameValue(names, name)
  draft.value = previous.value ?? ''
  error.value = ''
  visible.value = true
}
defineExpose({ open })

async function save() {
  if (
    !props.editable ||
    store.readOnly ||
    !store.octokitWrapper ||
    saving.value ||
    !draft.value.trim() ||
    draft.value.trim() === previous.value
  )
    return
  saving.value = true
  error.value = ''
  try {
    names = await saveName(
      store.octokitWrapper,
      key.value,
      previous.value,
      draft.value
    )
    ++version
    emit('loaded', names)
    visible.value = false
    notification.success({ title: '人名词典已更新', duration: 2000 })
  } catch (e: any) {
    error.value =
      (e.status ?? e.response?.status) === 409
        ? '词典刚被更新，请重试'
        : e.message || '保存失败，请检查工作仓库写入权限'
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <n-modal
    v-model:show="visible"
    preset="card"
    style="width: min(420px, 92vw)"
    :title="previous === undefined ? '添加译名' : '编辑译名'"
    :closable="!saving"
    :mask-closable="false"
    :close-on-esc="!saving"
  >
    <p>日文原名 {{ key }}</p>
    <n-input
      v-model:value="draft"
      placeholder="输入中文译名"
      :disabled="saving"
    />
    <p>保存后会直接更新工作仓库的共享人名词典，适用于所有同名对话。</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <template #footer>
      <div style="display: flex; justify-content: flex-end; gap: 12px">
        <n-button :disabled="saving" @click="visible = false">取消</n-button>
        <n-button
          type="primary"
          :loading="saving"
          :disabled="!draft.trim() || draft.trim() === previous"
          @click="save"
        >
          保存到词典
        </n-button>
      </div>
    </template>
  </n-modal>
</template>
