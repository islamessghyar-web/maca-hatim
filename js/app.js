/**
 * Main application logic
 */
import { Viewer } from "./viewer.js";
import { generateAnimationWithFallback, GEMINI_MODELS } from "./gemini.js";

const $ = (sel) => document.querySelector(sel);

const apiKeyInput = $("#apiKey");
const saveKeyBtn = $("#saveKeyBtn");
const dropZone = $("#dropZone");
const modelFile = $("#modelFile");
const modelInfo = $("#modelInfo");
const promptInput = $("#prompt");
const generateBtn = $("#generateBtn");
const statusEl = $("#status");
const modelList = $("#modelList");
const overlay = $("#overlay");

const playBtn = $("#playBtn");
const pauseBtn = $("#pauseBtn");
const resetBtn = $("#resetBtn");
const speedInput = $("#speed");

const downloadJsonBtn = $("#downloadJsonBtn");
const downloadPlayCanvasBtn = $("#downloadPlayCanvasBtn");
const downloadThreeBtn = $("#downloadThreeBtn");

let viewer = null;
let currentModelInfo = null;
let lastAnimationData = null;

// Init
function init() {
  viewer = new Viewer($("#viewer"));

  // Restore API key
  const savedKey = localStorage.getItem("gemini_api_key");
  if (savedKey) {
    apiKeyInput.value = savedKey;
  }

  // Event listeners
  saveKeyBtn.addEventListener("click", () => {
    const key = apiKeyInput.value.trim();
    if (key) {
      localStorage.setItem("gemini_api_key", key);
      statusEl.textContent = "✅ تم حفظ المفتاح محليًا";
      statusEl.className = "status success";
    }
  });

  dropZone.addEventListener("click", () => modelFile.click());
  dropZone.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropZone.classList.add("dragover");
  });
  dropZone.addEventListener("dragleave", () => dropZone.classList.remove("dragover"));
  dropZone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropZone.classList.remove("dragover");
    if (e.dataTransfer.files.length) {
      handleFile(e.dataTransfer.files[0]);
    }
  });

  modelFile.addEventListener("change", () => {
    if (modelFile.files.length) handleFile(modelFile.files[0]);
  });

  generateBtn.addEventListener("click", onGenerate);

  playBtn.addEventListener("click", () => viewer.play());
  pauseBtn.addEventListener("click", () => viewer.pause());
  resetBtn.addEventListener("click", () => viewer.reset());
  speedInput.addEventListener("input", () => viewer.setSpeed(parseFloat(speedInput.value)));

  downloadJsonBtn.addEventListener("click", () => {
    if (!lastAnimationData) return;
    downloadText(JSON.stringify(lastAnimationData, null, 2), "animation.json", "application/json");
  });

  downloadPlayCanvasBtn.addEventListener("click", () => {
    const code = viewer.generatePlayCanvasCode();
    downloadText(code, "ai-anim-playcanvas.js", "text/javascript");
  });

  downloadThreeBtn.addEventListener("click", () => {
    const code = viewer.generateThreeCode();
    downloadText(code, "ai-anim-three.js", "text/javascript");
  });
}

async function handleFile(file) {
  if (!file) return;
  const ext = file.name.split(".").pop().toLowerCase();
  if (!["glb", "gltf", "fbx"].includes(ext)) {
    setStatus("صيغة غير مدعومة. استخدم GLB أو GLTF من Blender.", "error");
    return;
  }

  setStatus("جارٍ تحميل المجسم...", "loading");
  overlay.classList.add("hidden");

  try {
    currentModelInfo = await viewer.loadModel(file);
    modelInfo.innerHTML = `
      <strong>${file.name}</strong><br/>
      الحجم التقريبي: ${currentModelInfo.size.toFixed(1)} وحدة<br/>
      العظام: ${currentModelInfo.bones.length || "لا يوجد"}<br/>
      ${currentModelInfo.hasAnimations ? "يحتوي على تحريكات مدمجة" : "بدون تحريكات مدمجة"}
    `;
    modelInfo.classList.remove("hidden");
    generateBtn.disabled = false;
    setStatus("تم تحميل المجسم بنجاح. اكتب أمر التحريك واضغط توليد.", "success");
  } catch (err) {
    console.error(err);
    setStatus("فشل تحميل المجسم: " + err.message, "error");
    overlay.classList.remove("hidden");
  }
}

async function onGenerate() {
  const apiKey = apiKeyInput.value.trim();
  if (!apiKey) {
    setStatus("أدخل مفتاح Gemini API أولاً.", "error");
    return;
  }
  if (!currentModelInfo) {
    setStatus("ارفع مجسمًا أولاً.", "error");
    return;
  }
  const prompt = promptInput.value.trim();
  if (!prompt) {
    setStatus("اكتب أمر التحريك.", "error");
    return;
  }

  generateBtn.disabled = true;
  setStatus("جارٍ التواصل مع Gemini... جاري تجربة النماذج", "loading");
  resetModelListUI();

  try {
    const data = await generateAnimationWithFallback(
      apiKey,
      prompt,
      currentModelInfo,
      (modelName, status) => {
        updateModelListUI(modelName, status);
        if (status === "trying") {
          setStatus(`يجرب النموذج: ${modelName}...`, "loading");
        }
      }
    );

    lastAnimationData = data;
    viewer.applyAnimationData(data);

    playBtn.disabled = false;
    pauseBtn.disabled = false;
    resetBtn.disabled = false;
    downloadJsonBtn.disabled = false;
    downloadPlayCanvasBtn.disabled = false;
    downloadThreeBtn.disabled = false;

    setStatus(`✅ تم توليد التحريك بنجاح! المدة: ${data.duration || "?"} ثانية`, "success");
  } catch (err) {
    console.error(err);
    setStatus("❌ فشل التوليد: " + err.message, "error");
  } finally {
    generateBtn.disabled = false;
  }
}

function setStatus(msg, type = "") {
  statusEl.textContent = msg;
  statusEl.className = "status " + type;
}

function resetModelListUI() {
  modelList.querySelectorAll("li").forEach((li) => {
    li.className = "";
  });
}

function updateModelListUI(modelName, status) {
  const li = modelList.querySelector(`[data-model="${modelName}"]`);
  if (li) {
    li.className = status; // trying | success | failed
  }
}

function downloadText(text, filename, mime) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// Start
init();
