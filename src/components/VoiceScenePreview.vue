<script setup lang="ts">
import { ref } from 'vue'
import { voiceScenes, type VoiceScene } from '../helper/home-voice'

defineProps<{ scene: VoiceScene; ja: string; zh: string }>()
const stars = ref(true)
const notes: Record<VoiceScene, string> = {
  home: '等级框与换人按钮之间，靠左显示。',
  dearness: '对齐开始培育按钮中心，上下间距相等。',
  costume: '靠左显示，避开发型与服装名称。',
  schedule: '仅点按角色触发。无星标时，预留一个倒计时框的高度。',
  login: '在标题与奖励框之间居中，右侧对齐奖励框。',
}
</script>

<template>
  <figure>
    <figcaption>{{ voiceScenes[scene] }} · 气泡位置示意</figcaption>
    <div class="frame" :class="[scene, { stars }]" aria-hidden="true">
      <div class="stage">
        <template v-if="scene === 'home'">
          <span class="level">PLv<br>84</span>
          <span class="switch">切换角色</span>
        </template>
        <template v-if="scene === 'home' || scene === 'dearness'">
          <span class="start">开始培育</span>
          <span class="footer">主页　帮助　返回</span>
        </template>
        <template v-if="scene === 'costume'">
          <span class="outfit">日常发型<br>服装名称</span>
          <span class="closet">服装　　　　发型</span>
        </template>
        <template v-if="scene === 'schedule'">
          <span class="countdown">选拔考试<br>6 日</span>
          <span v-if="stars" class="badge">★　　 0</span>
          <span class="choices">咨询　　慰问品　　特别指导</span>
        </template>
        <template v-if="scene === 'login'">
          <span class="title">登录签到奖励</span>
          <span class="reward">今日奖励</span>
        </template>
        <div class="bubble" :lang="zh.trim() ? 'zh-CN' : 'ja'">{{ zh.trim() || ja.trim() || '气泡位置' }}</div>
      </div>
    </div>
    <p>{{ zh.trim() ? '预览中文' : ja.trim() ? '未翻译，暂用日文示意' : '暂无台词' }}</p>
    <label v-if="scene === 'schedule'"><input v-model="stars" type="checkbox">显示星标黑条</label>
    <p>{{ notes[scene] }}</p>
  </figure>
</template>

<style scoped>
figure { margin: 0; padding: 12px; border-radius: 8px; background: #f1f5f9; text-align: center; color: var(--voice-muted); font-size: 13px; }
figcaption { font-weight: 600; color: var(--voice-ink); margin-bottom: 10px; }
.frame { container-type: inline-size; margin: auto; max-width: 210px; }
.stage { aspect-ratio: 9/16; position: relative; overflow: hidden; border-radius: 8px; font-size: 5.6cqw; line-height: 1.35; background: linear-gradient(155deg, #c0dce8, #e3e8e3 52%, #c7b49e); }
.stage::before, .stage::after { content: ''; position: absolute; width: 34%; height: 22%; left: 33%; top: 28%; border-radius: 50%; background: #64748b45; }
.stage::after { top: 50%; width: 54%; height: 55%; left: 23%; border-radius: 48% 48% 0 0; }
.stage > * { position: absolute; z-index: 1; left: 4%; background: #f8fafce0; padding: 1.6cqw 2.6cqw; border-radius: 2cqw; color: #334155; }
.stage .bubble { background: white; box-shadow: 0 1px 6px #0f172a26; white-space: pre-line; text-align: left; overflow-wrap: anywhere; border-radius: 4cqw; width: max-content; min-width: 27%; max-width: 52%; top: 16%; transform: translateY(-50%); font-size: 4cqw; font-weight: 400; }
.level { top: 2%; border-radius: 50%; }
.switch { top: 20%; }
.start { left: 25%; width: 50%; top: 78%; height: 10%; border-radius: 8cqw; display: grid; place-items: center; background: #e0f2fe; }
.footer { top: 91%; }
.dearness .bubble { left: 50%; top: 75%; transform: translate(-50%, -100%); max-width: 86%; }
.outfit { top: 3%; text-align: left; }
.closet { bottom: 10%; width: 92%; }
.costume .bubble { top: 15%; transform: none; }
.countdown { top: 2%; height: 9%; width: 24%; padding: 1cqw 0; font-size: 5cqw; }
.badge { top: 14%; height: 4%; padding: 0 2cqw; background: #334155; color: white; }
.choices { bottom: 14%; width: 92%; }
.schedule .bubble { top: 20%; transform: none; max-width: 30%; }
.schedule.stars .bubble { top: 21%; }
.login .stage::before { left: 11%; }
.login .stage::after { left: 1%; }
.title { top: 8%; height: 9%; width: 92%; background: #ffedd5; color: #9a3412; font-size: 7cqw; }
.reward { left: auto; right: 2%; top: 34%; width: 51%; height: 18%; background: #1e293bd4; color: white; display: grid; place-items: center; }
.login .bubble { top: 25.5%; left: auto; right: 2%; }
label { display: flex; align-items: center; justify-content: center; min-height: 44px; gap: 6px; cursor: pointer; }
p { margin: 6px 0 0; line-height: 1.5; }
</style>
