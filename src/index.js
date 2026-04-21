const EXT_ID = 'omnivoice_tts';
const MODULE_NAME = 'OmniVoice';
const CLONE_PREFIX = 'clone:';

const defaults = {
  baseUrl: 'http://127.0.0.1:8880',
  apiKey: '',
  model: 'omnivoice',
  responseFormat: 'wav',
  languageId: '',
  speed: '',
  duration: '',
  numStep: 32,
  guidanceScale: 2.0,
  classTemperature: 0.0,
  positionTemperature: 5.0,
  tShift: 0.1,
  layerPenaltyFactor: 5.0,
  denoise: true,
  postprocessOutput: true,
  audioChunkDuration: 15.0,
  audioChunkThreshold: 30.0,
  designInstruct: 'female, low pitch, british accent',
  cloneRefText: '',
  clonePreprocessPrompt: true,
  customVoices: 'auto\nfemale\nmale\nfemale_en\nmale_en\nfemale_br\nmale_br\nchild\nelderly\nwhisper',
  savedClones: []
};

let bootstrapSettings = null;
let ttsModule = null;

function stContext() {
  return globalThis.SillyTavern?.getContext?.() || globalThis.getContext?.() || {};
}

function ensureSettingsShape(settings = {}) {
  const merged = Object.assign({}, defaults, settings || {});
  if (!Array.isArray(merged.savedClones)) merged.savedClones = [];
  return merged;
}

function legacySettings() {
  const legacy = stContext()?.extensionSettings?.[EXT_ID];
  if (!legacy || typeof legacy !== 'object') return null;
  return ensureSettingsShape(legacy);
}

function activeProvider() {
  return globalThis.__omniVoiceProviderInstance || null;
}

function extSettings() {
  const provider = activeProvider();
  if (provider?.settings) {
    provider.settings = ensureSettingsShape(provider.settings);
    return provider.settings;
  }
  if (!bootstrapSettings) bootstrapSettings = legacySettings() || ensureSettingsShape();
  return bootstrapSettings;
}

async function getTtsModule() {
  if (!ttsModule) ttsModule = await import('/scripts/extensions/tts/index.js');
  return ttsModule;
}

async function persist() {
  const provider = activeProvider();
  if (provider?.settings) {
    provider.settings = ensureSettingsShape(provider.settings);
    bootstrapSettings = provider.settings;
  } else {
    bootstrapSettings = ensureSettingsShape(extSettings());
  }

  const mod = await getTtsModule();
  if (provider?.settings && typeof mod.saveTtsProviderSettings === 'function') {
    mod.saveTtsProviderSettings();
    return;
  }

  const ctx = stContext();
  if (typeof ctx.saveSettingsDebounced === 'function') {
    await ctx.saveSettingsDebounced();
  }
}

function normalizeBase(url) {
  return (url || '').replace(/\/$/, '').replace(/\/v1$/, '');
}

function apiBase() {
  return `${normalizeBase(extSettings().baseUrl)}/v1`;
}

function authHeaders(contentType = 'application/json') {
  const s = extSettings();
  const h = {};
  if (contentType) h['Content-Type'] = contentType;
  if (s.apiKey) h['Authorization'] = `Bearer ${s.apiKey}`;
  return h;
}

async function requestJson(path, init = {}) {
  const res = await fetch(`${apiBase()}${path}`, init);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return await res.json();
}

async function requestAudio(path, init = {}) {
  const res = await fetch(`${apiBase()}${path}`, init);
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`${res.status} ${res.statusText} ${text}`.trim());
  }
  return await res.blob();
}

function num(v) {
  return v === '' || v === null || typeof v === 'undefined' ? undefined : Number(v);
}

function speechPayload(text, voiceId) {
  const s = extSettings();
  const payload = {
    model: s.model || 'omnivoice',
    input: text,
    voice: voiceId || 'auto',
    response_format: s.responseFormat || 'wav',
    num_step: Number(s.numStep),
    guidance_scale: Number(s.guidanceScale),
    class_temperature: Number(s.classTemperature),
    position_temperature: Number(s.positionTemperature),
    t_shift: Number(s.tShift),
    layer_penalty_factor: Number(s.layerPenaltyFactor),
    denoise: !!s.denoise,
    postprocess_output: !!s.postprocessOutput,
    audio_chunk_duration: Number(s.audioChunkDuration),
    audio_chunk_threshold: Number(s.audioChunkThreshold)
  };
  const speed = num(s.speed);
  const duration = num(s.duration);
  if (s.languageId) payload.language_id = s.languageId;
  if (typeof speed !== 'undefined') payload.speed = speed;
  if (typeof duration !== 'undefined') payload.duration = duration;
  return payload;
}

function cloneFormData(text, cloneProfile, fileOverride = null) {
  const s = extSettings();
  const form = new FormData();
  form.set('text', text);
  if (fileOverride) form.set('ref_audio', fileOverride);
  else if (cloneProfile?.refAudioBase64) form.set('ref_audio_base64', cloneProfile.refAudioBase64);
  if (cloneProfile?.refText) form.set('ref_text', cloneProfile.refText);
  if (cloneProfile?.languageId || s.languageId) form.set('language_id', cloneProfile?.languageId || s.languageId);
  if (num(cloneProfile?.speed ?? s.speed) !== undefined) form.set('speed', String(num(cloneProfile?.speed ?? s.speed)));
  if (num(cloneProfile?.duration ?? s.duration) !== undefined) form.set('duration', String(num(cloneProfile?.duration ?? s.duration)));
  form.set('num_step', String(Number(cloneProfile?.numStep ?? s.numStep)));
  form.set('guidance_scale', String(Number(cloneProfile?.guidanceScale ?? s.guidanceScale)));
  form.set('preprocess_prompt', String(typeof cloneProfile?.preprocessPrompt === 'boolean' ? cloneProfile.preprocessPrompt : !!s.clonePreprocessPrompt));
  form.set('postprocess_output', String(!!s.postprocessOutput));
  form.set('audio_chunk_duration', String(Number(s.audioChunkDuration)));
  form.set('audio_chunk_threshold', String(Number(s.audioChunkThreshold)));
  form.set('response_format', s.responseFormat || 'wav');
  return form;
}

function cloneUrlEncodedPayload(text, cloneProfile) {
  const s = extSettings();
  const form = new URLSearchParams();
  form.set('text', text);
  if (cloneProfile?.refAudioBase64) form.set('ref_audio_base64', cloneProfile.refAudioBase64);
  form.set('num_step', String(Number(cloneProfile?.numStep ?? s.numStep)));
  form.set('guidance_scale', String(Number(cloneProfile?.guidanceScale ?? s.guidanceScale)));
  form.set('preprocess_prompt', String(typeof cloneProfile?.preprocessPrompt === 'boolean' ? cloneProfile.preprocessPrompt : !!s.clonePreprocessPrompt));
  form.set('postprocess_output', String(!!s.postprocessOutput));
  form.set('audio_chunk_duration', String(Number(s.audioChunkDuration)));
  form.set('audio_chunk_threshold', String(Number(s.audioChunkThreshold)));
  form.set('response_format', s.responseFormat || 'wav');
  if (cloneProfile?.refText) form.set('ref_text', cloneProfile.refText);
  if (cloneProfile?.languageId || s.languageId) form.set('language_id', cloneProfile?.languageId || s.languageId);
  if (num(cloneProfile?.speed ?? s.speed) !== undefined) form.set('speed', String(num(cloneProfile?.speed ?? s.speed)));
  if (num(cloneProfile?.duration ?? s.duration) !== undefined) form.set('duration', String(num(cloneProfile?.duration ?? s.duration)));
  return form;
}


async function fileToBase64(file) {
  const buffer = await file.arrayBuffer();
  let binary = '';
  const bytes = new Uint8Array(buffer);
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function setStatus(msg) {
  const el = document.getElementById('omv_status');
  if (el) el.textContent = msg;
}

function setAudio(blob, name = 'omnivoice-sample.wav') {
  const audio = document.getElementById('omv_audio');
  const dl = document.getElementById('omv_download');
  if (!audio || !dl) return;
  const url = URL.createObjectURL(blob);
  audio.src = url;
  dl.href = url;
  dl.download = name;
}

function savedCloneLabel(profile) {
  return `${profile.name} (clone)`;
}

function findCloneProfile(voiceId) {
  const id = String(voiceId || '');
  if (!id.startsWith(CLONE_PREFIX)) return null;
  return extSettings().savedClones.find(x => x.voice_id === id) || null;
}

function renderSavedClones() {
  const host = document.getElementById('omv_savedClones');
  if (!host) return;
  const clones = extSettings().savedClones || [];
  if (!clones.length) {
    host.innerHTML = '<div>No saved cloned voices yet.</div>';
    return;
  }
  host.replaceChildren();
  clones.forEach((clone, index) => {
    const row = document.createElement('div');
    row.className = 'omv-clone-row';
    row.dataset.index = String(index);

    const title = document.createElement('strong');
    title.textContent = clone.name;

    const voiceLine = document.createElement('div');
    voiceLine.append('Voice ID: ');
    const voiceCode = document.createElement('code');
    voiceCode.textContent = clone.voice_id;
    voiceLine.append(voiceCode);

    const langLine = document.createElement('div');
    langLine.textContent = `Language: ${clone.languageId || 'auto'}`;

    const actions = document.createElement('div');
    actions.className = 'omv-actions';

    const previewBtn = document.createElement('button');
    previewBtn.type = 'button';
    previewBtn.className = 'menu_button omv-preview-clone';
    previewBtn.dataset.voiceId = clone.voice_id;
    previewBtn.textContent = 'Preview';

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'menu_button omv-delete-clone';
    deleteBtn.dataset.voiceId = clone.voice_id;
    deleteBtn.textContent = 'Delete';

    actions.append(previewBtn, deleteBtn);
    row.append(title, voiceLine, langLine, actions);
    host.append(row);
  });

  host.querySelectorAll('.omv-preview-clone').forEach(btn => btn.addEventListener('click', async (e) => {
    const voiceId = e.currentTarget.dataset.voiceId;
    try {
      const provider = globalThis.__omniVoiceProviderInstance || new OmniVoiceProvider();
      const url = await provider.previewTtsVoice(voiceId);
      const audio = document.getElementById('omv_audio');
      const dl = document.getElementById('omv_download');
      if (audio) audio.src = url;
      if (dl) { dl.href = url; dl.download = 'omnivoice-clone-preview.wav'; }
      setStatus(`Preview ready for ${voiceId}.`);
    } catch (err) {
      setStatus(`Preview failed: ${err.message}`);
    }
  }));

  host.querySelectorAll('.omv-delete-clone').forEach(btn => btn.addEventListener('click', async (e) => {
    const voiceId = e.currentTarget.dataset.voiceId;
    const s = extSettings();
    s.savedClones = (s.savedClones || []).filter(x => x.voice_id !== voiceId);
    if (globalThis.__omniVoiceProviderInstance?.settings) {
      globalThis.__omniVoiceProviderInstance.settings.savedClones = s.savedClones;
    }
    await persist();
    renderSavedClones();
    setStatus(`Deleted ${voiceId}. Refresh voices in TTS to update character selection.`);
  }));
}

class OmniVoiceProvider {
  settings;
  voices = [];

  constructor() {
    this.settings = ensureSettingsShape(extSettings());
  }

  get settingsHtml() {
    return `
      <div class="omv-panel">
        <div class="omv-section">
          <label class="omv-field"><span>Base URL</span><input id="omv_baseUrl" type="text" placeholder="http://127.0.0.1:8880"></label>
          <label class="omv-field"><span>API key</span><input id="omv_apiKey" type="password" placeholder="Optional bearer token"></label>
          <label class="omv-field"><span>Model</span><input id="omv_model" type="text"></label>
          <label class="omv-field"><span>Response format</span>
            <select id="omv_responseFormat"><option>wav</option><option>mp3</option><option>flac</option><option>ogg</option><option>opus</option></select>
          </label>
          <label class="omv-field"><span>Language ID</span><input id="omv_languageId" type="text" placeholder="en, pt, zh..."></label>
          <label class="omv-field"><span>Custom/preset voices (one per line)</span><textarea id="omv_customVoices" rows="5"></textarea></label>
          <div class="omv-actions">
            <button id="omv_refreshVoices" type="button" class="menu_button">Refresh OmniVoice voices</button>
            <button id="omv_health" type="button" class="menu_button">Health</button>
          </div>
        </div>

        <div class="omv-section">
          <h4>Advanced generation</h4>
          <div class="omv-grid">
            <label class="omv-field"><span>Speed</span><input id="omv_speed" type="number" step="0.1"></label>
            <label class="omv-field"><span>Duration</span><input id="omv_duration" type="number" step="0.1"></label>
            <label class="omv-field"><span>num_step</span><input id="omv_numStep" type="number" min="1" max="128"></label>
            <label class="omv-field"><span>guidance_scale</span><input id="omv_guidanceScale" type="number" step="0.1"></label>
            <label class="omv-field"><span>class_temperature</span><input id="omv_classTemperature" type="number" step="0.1"></label>
            <label class="omv-field"><span>position_temperature</span><input id="omv_positionTemperature" type="number" step="0.1"></label>
            <label class="omv-field"><span>t_shift</span><input id="omv_tShift" type="number" step="0.01"></label>
            <label class="omv-field"><span>layer_penalty_factor</span><input id="omv_layerPenaltyFactor" type="number" step="0.1"></label>
            <label class="omv-field"><span>audio_chunk_duration</span><input id="omv_audioChunkDuration" type="number" step="0.1"></label>
            <label class="omv-field"><span>audio_chunk_threshold</span><input id="omv_audioChunkThreshold" type="number" step="0.1"></label>
            <label class="omv-field"><span><input id="omv_denoise" type="checkbox"> denoise</span></label>
            <label class="omv-field"><span><input id="omv_postprocessOutput" type="checkbox"> postprocess_output</span></label>
          </div>
        </div>

        <div class="omv-section">
          <h4>Saved cloned voices</h4>
          <div id="omv_savedClones"></div>
          <div class="omv-note">Saved clones become selectable voices for character voice mapping after you refresh voices.</div>
        </div>

        <div class="omv-section">
          <h4>Voice design test</h4>
          <label class="omv-field"><span>instruct</span><input id="omv_designInstruct" type="text"></label>
          <label class="omv-field"><span>Text</span><textarea id="omv_designText" rows="3"></textarea></label>
          <div class="omv-actions"><button id="omv_designVoice" type="button" class="menu_button">Generate design sample</button></div>
        </div>

        <div class="omv-section">
          <h4>Voice clone test</h4>
          <label class="omv-field"><span>Clone name</span><input id="omv_cloneName" type="text" placeholder="e.g. clone-amelia"></label>
          <label class="omv-field"><span>Reference audio</span><input id="omv_refAudio" type="file" accept=".wav,.mp3,.m4a,audio/*"></label>
          <label class="omv-field"><span>ref_text</span><textarea id="omv_cloneRefText" rows="2"></textarea></label>
          <label class="omv-field"><span>Text</span><textarea id="omv_cloneText" rows="3"></textarea></label>
          <label class="omv-field"><span><input id="omv_clonePreprocessPrompt" type="checkbox"> preprocess_prompt</span></label>
          <div class="omv-actions">
            <button id="omv_cloneVoice" type="button" class="menu_button">Generate clone sample</button>
            <button id="omv_saveClone" type="button" class="menu_button">Save clone as selectable voice</button>
          </div>
        </div>

        <div class="omv-section">
          <div id="omv_status">Ready.</div>
          <audio id="omv_audio" controls class="omv-audio"></audio>
          <div class="omv-actions"><a id="omv_download" class="menu_button" href="#">Download audio</a></div>
        </div>
      </div>`;
  }

  async loadSettings(settings) {
    this.settings = ensureSettingsShape(Object.assign({}, legacySettings() || {}, this.settings || {}, settings || {}));
    bootstrapSettings = this.settings;
    await persist();
  }

  async onSettingsChange() {
    this.settings = ensureSettingsShape(this.settings || {});
    bootstrapSettings = this.settings;
    await persist();
  }

  async checkReady() {
    return !!this.settings.baseUrl;
  }

  async getVoice(voiceName) {
    if (!voiceName) return null;
    const voices = await this.fetchTtsVoiceObjects();
    return voices.find(v => v.name === voiceName || v.voice_id === voiceName) || { name: voiceName, voice_id: voiceName, lang: this.settings.languageId || 'und' };
  }

  async fetchTtsVoiceObjects() {
    const manual = (this.settings.customVoices || '')
      .split(/\r?\n/)
      .map(v => v.trim())
      .filter(Boolean)
      .map(v => ({ name: v, voice_id: v, preview_url: '', lang: this.settings.languageId || 'und' }));

    const clones = (this.settings.savedClones || []).map(profile => ({
      name: savedCloneLabel(profile),
      voice_id: profile.voice_id,
      preview_url: '',
      lang: profile.languageId || this.settings.languageId || 'und'
    }));

    try {
      const data = await requestJson('/voices', { headers: authHeaders(null) });
      let remote = [];
      if (Array.isArray(data)) {
        remote = data.map(v => ({ name: String(v), voice_id: String(v), preview_url: '', lang: this.settings.languageId || 'und' }));
      } else if (Array.isArray(data?.voices)) {
        remote = data.voices.map(v => ({ name: String(v.name || v.voice_id || v.id || v), voice_id: String(v.voice_id || v.id || v.name || v), preview_url: v.preview_url || '', lang: v.lang || this.settings.languageId || 'und' }));
      }
      const map = new Map();
      [...manual, ...clones, ...remote].forEach(v => map.set(v.voice_id, v));
      this.voices = [...map.values()];
      return this.voices;
    } catch {
      const map = new Map();
      [...manual, ...clones].forEach(v => map.set(v.voice_id, v));
      this.voices = [...map.values()];
      return this.voices;
    }
  }

  async generateTts(text, voiceId) {
    const cloneProfile = findCloneProfile(voiceId);
    if (cloneProfile) {
      const blob = await requestAudio('/audio/clone', {
        method: 'POST',
        headers: authHeaders('application/x-www-form-urlencoded'),
        body: cloneUrlEncodedPayload(text, cloneProfile).toString()
      });
      return URL.createObjectURL(blob);
    }

    const blob = await requestAudio('/audio/speech', {
      method: 'POST',
      headers: authHeaders('application/json'),
      body: JSON.stringify(speechPayload(text, voiceId))
    });
    return URL.createObjectURL(blob);
  }

  async previewTtsVoice(voiceId) {
    return await this.generateTts('Hello from OmniVoice in SillyTavern.', voiceId || 'auto');
  }
}

function bindField(id, key, opts = {}) {
  const el = document.getElementById(id);
  const s = extSettings();
  if (!el) return;
  if (el.type === 'checkbox') el.checked = !!s[key];
  else el.value = s[key] ?? '';
  const apply = async () => {
    const value = el.type === 'checkbox' ? el.checked : (opts.parse ? opts.parse(el.value) : el.value);
    s[key] = value;
    if (globalThis.__omniVoiceProviderInstance) {
      globalThis.__omniVoiceProviderInstance.settings = globalThis.__omniVoiceProviderInstance.settings || {};
      globalThis.__omniVoiceProviderInstance.settings[key] = value;
    }
    await persist();
  };
  el.addEventListener('input', apply);
  el.addEventListener('change', apply);
}

async function wireProviderUi() {
  bindField('omv_baseUrl', 'baseUrl');
  bindField('omv_apiKey', 'apiKey');
  bindField('omv_model', 'model');
  bindField('omv_responseFormat', 'responseFormat');
  bindField('omv_languageId', 'languageId');
  bindField('omv_customVoices', 'customVoices');
  bindField('omv_speed', 'speed');
  bindField('omv_duration', 'duration');
  bindField('omv_numStep', 'numStep');
  bindField('omv_guidanceScale', 'guidanceScale');
  bindField('omv_classTemperature', 'classTemperature');
  bindField('omv_positionTemperature', 'positionTemperature');
  bindField('omv_tShift', 'tShift');
  bindField('omv_layerPenaltyFactor', 'layerPenaltyFactor');
  bindField('omv_audioChunkDuration', 'audioChunkDuration');
  bindField('omv_audioChunkThreshold', 'audioChunkThreshold');
  bindField('omv_denoise', 'denoise');
  bindField('omv_postprocessOutput', 'postprocessOutput');
  bindField('omv_designInstruct', 'designInstruct');
  bindField('omv_cloneRefText', 'cloneRefText');
  bindField('omv_clonePreprocessPrompt', 'clonePreprocessPrompt');

  renderSavedClones();

  document.getElementById('omv_refreshVoices')?.addEventListener('click', async (event) => {
    event.preventDefault();
    event.stopPropagation();
    try {
      const provider = globalThis.__omniVoiceProviderInstance || new OmniVoiceProvider();
      globalThis.__omniVoiceProviderInstance = provider;
      provider.settings = Object.assign(provider.settings || {}, extSettings());
      await provider.onSettingsChange();
      const voices = await provider.fetchTtsVoiceObjects();
      await persist();
      setStatus(`Loaded ${voices.length} voices. Saved clones are now available to character voice mapping.`);
    } catch (err) {
      setStatus(`Voice refresh failed: ${err.message}`);
    }
    return false;
  });

  document.getElementById('omv_health')?.addEventListener('click', async (event) => {
    event.preventDefault();
    event.stopPropagation();
    try {
      const base = normalizeBase(extSettings().baseUrl);
      const res = await fetch(`${base}/health`, { headers: authHeaders(null) });
      const data = await res.json();
      setStatus(`Health: ${JSON.stringify(data)}`);
    } catch (err) {
      setStatus(`Health failed: ${err.message}`);
    }
  });

  document.getElementById('omv_designVoice')?.addEventListener('click', async (event) => {
    event.preventDefault();
    const s = extSettings();
    const text = document.getElementById('omv_designText')?.value?.trim();
    if (!text) return setStatus('Enter design text first.');
    setStatus('Generating design sample...');
    try {
      const form = new URLSearchParams();
      form.set('text', text);
      form.set('instruct', s.designInstruct || defaults.designInstruct);
      if (s.languageId) form.set('language_id', s.languageId);
      if (num(s.speed) !== undefined) form.set('speed', String(num(s.speed)));
      if (num(s.duration) !== undefined) form.set('duration', String(num(s.duration)));
      form.set('num_step', String(Number(s.numStep)));
      form.set('guidance_scale', String(Number(s.guidanceScale)));
      form.set('postprocess_output', String(!!s.postprocessOutput));
      form.set('audio_chunk_duration', String(Number(s.audioChunkDuration)));
      form.set('audio_chunk_threshold', String(Number(s.audioChunkThreshold)));
      form.set('response_format', s.responseFormat || 'wav');
      const blob = await requestAudio('/audio/design', {
        method: 'POST',
        headers: authHeaders('application/x-www-form-urlencoded'),
        body: form.toString()
      });
      setAudio(blob, `omnivoice-design.${s.responseFormat || 'wav'}`);
      setStatus('Design sample ready.');
    } catch (err) {
      setStatus(`Design sample failed: ${err.message}`);
    }
  });

  document.getElementById('omv_cloneVoice')?.addEventListener('click', async (event) => {
    event.preventDefault();
    const s = extSettings();
    const text = document.getElementById('omv_cloneText')?.value?.trim();
    const file = document.getElementById('omv_refAudio')?.files?.[0];
    if (!text) return setStatus('Enter clone text first.');
    if (!file) return setStatus('Choose a reference audio file.');
    setStatus('Generating clone sample...');
    try {
      const h = s.apiKey ? { Authorization: `Bearer ${s.apiKey}` } : {};
      const blob = await requestAudio('/audio/clone', {
        method: 'POST',
        headers: h,
        body: cloneFormData(text, {
          refText: document.getElementById('omv_cloneRefText')?.value?.trim(),
          languageId: s.languageId,
          speed: s.speed,
          duration: s.duration,
          numStep: s.numStep,
          guidanceScale: s.guidanceScale,
          preprocessPrompt: !!s.clonePreprocessPrompt
        }, file)
      });
      setAudio(blob, `omnivoice-clone.${s.responseFormat || 'wav'}`);
      setStatus('Clone sample ready.');
    } catch (err) {
      setStatus(`Clone sample failed: ${err.message}`);
    }
  });

  document.getElementById('omv_saveClone')?.addEventListener('click', async (event) => {
    event.preventDefault();
    try {
      const s = extSettings();
      const file = document.getElementById('omv_refAudio')?.files?.[0];
      const name = document.getElementById('omv_cloneName')?.value?.trim();
      const refText = document.getElementById('omv_cloneRefText')?.value?.trim();
      if (!name) return setStatus('Enter a clone name first.');
      if (!file) return setStatus('Choose a reference audio file first.');
      const base64 = await fileToBase64(file);
      const voiceId = `${CLONE_PREFIX}${name}`;
      const profile = {
        name,
        voice_id: voiceId,
        refAudioBase64: base64,
        refText,
        languageId: s.languageId || '',
        speed: s.speed,
        duration: s.duration,
        numStep: s.numStep,
        guidanceScale: s.guidanceScale,
        preprocessPrompt: !!s.clonePreprocessPrompt,
        fileName: file.name,
        mimeType: file.type || 'audio/*'
      };
      s.savedClones = (s.savedClones || []).filter(x => x.voice_id !== voiceId);
      s.savedClones.push(profile);
      if (globalThis.__omniVoiceProviderInstance?.settings) {
        globalThis.__omniVoiceProviderInstance.settings.savedClones = s.savedClones;
      }
      await persist();
      renderSavedClones();
      setStatus(`Saved clone ${voiceId}. Press Refresh OmniVoice voices, then choose it in the character voice map.`);
    } catch (err) {
      setStatus(`Saving clone failed: ${err.message}`);
    }
  });
}

async function register() {
  const mod = await getTtsModule();
  const registerTtsProvider = mod.registerTtsProvider;
  if (typeof registerTtsProvider !== 'function') throw new Error('registerTtsProvider not available');
  const ProviderClass = class extends OmniVoiceProvider {
    constructor(...args) {
      super(...args);
      globalThis.__omniVoiceProviderInstance = this;
    }
  };
  registerTtsProvider(MODULE_NAME, ProviderClass);

  const observer = new MutationObserver(() => {
    if (document.getElementById('omv_baseUrl')) {
      wireProviderUi();
      observer.disconnect();
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
}

register().catch(err => console.error('OmniVoice TTS provider registration failed', err));
