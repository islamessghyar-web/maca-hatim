/**
 * Gemini API client with automatic model fallback
 */

const GEMINI_MODELS = [
  "gemini-3.7-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.1-pro-preview",
  "gemini-3.1-flash-lite",
  "gemini-2.5-pro",
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite"
];

const SYSTEM_PROMPT = `You are an expert 3D animation engineer specialized in generating keyframe animation data for Three.js and PlayCanvas.

Your task: Given a description of a desired animation and information about a 3D model (hierarchy, bone names if any, approximate size), output ONLY a valid JSON object describing the animation. No markdown, no explanation, no code fences.

JSON schema:
{
  "name": "string - animation name",
  "duration": number (seconds),
  "loop": boolean,
  "tracks": [
    {
      "target": "root" | "bone:BoneName" | "object:ObjectName",
      "property": "position" | "rotation" | "scale",
      "interpolation": "linear" | "smooth",
      "times": [number, number, ...],   // seconds, starting from 0
      "values": [number, number, ...]  // for position/scale: x,y,z,x,y,z...  for rotation: quaternion x,y,z,w,x,y,z,w...
    }
  ],
  "notes": "optional short note"
}

Rules:
- Prefer simple root-level rotation/position/scale animations if the model has no clear bones.
- If bones are provided, try to animate relevant bones (e.g. arm, leg, head).
- Keep duration between 2 and 8 seconds unless the user asks otherwise.
- Values must be numbers only.
- For rotation use unit quaternions (normalize them).
- times array and values array lengths must match the property (3 values per time for pos/scale, 4 for rotation).
- Output pure JSON only.`;

/**
 * Call Gemini with fallback across models
 * @param {string} apiKey
 * @param {string} userPrompt
 * @param {object} modelInfo - { bones: string[], objects: string[], size: number }
 * @param {function} onModelTry - callback(modelName, status: 'trying'|'success'|'failed')
 * @returns {Promise<object>} parsed JSON animation data
 */
export async function generateAnimationWithFallback(apiKey, userPrompt, modelInfo, onModelTry) {
  const fullPrompt = `
User animation request: ${userPrompt}

Model information:
- Approximate size / scale: ${modelInfo.size || "unknown"}
- Available bones (if any): ${modelInfo.bones?.length ? modelInfo.bones.join(", ") : "none detected"}
- Top-level objects: ${modelInfo.objects?.slice(0, 20).join(", ") || "root only"}

Generate the animation JSON now.
`;

  let lastError = null;

  for (const model of GEMINI_MODELS) {
    onModelTry?.(model, "trying");
    try {
      const result = await callGemini(apiKey, model, fullPrompt);
      onModelTry?.(model, "success");
      return result;
    } catch (err) {
      console.warn(`Model ${model} failed:`, err.message);
      onModelTry?.(model, "failed");
      lastError = err;
      // continue to next model
    }
  }

  throw new Error(`جميع نماذج Gemini فشلت. آخر خطأ: ${lastError?.message || "unknown"}`);
}

async function callGemini(apiKey, model, prompt) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const body = {
    contents: [
      {
        role: "user",
        parts: [{ text: prompt }]
      }
    ],
    systemInstruction: {
      parts: [{ text: SYSTEM_PROMPT }]
    },
    generationConfig: {
      temperature: 0.4,
      maxOutputTokens: 4096,
      responseMimeType: "application/json"
    }
  };

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`HTTP ${res.status}: ${errText.slice(0, 200)}`);
  }

  const data = await res.json();

  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) {
    throw new Error("لا يوجد رد نصي من النموذج");
  }

  // Clean possible markdown leftovers
  let cleaned = text.trim();
  if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  }

  const parsed = JSON.parse(cleaned);
  if (!parsed.tracks || !Array.isArray(parsed.tracks)) {
    throw new Error("JSON غير صالح: لا يوجد tracks");
  }
  return parsed;
}

export { GEMINI_MODELS };
