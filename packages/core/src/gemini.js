import {ApiError, possibleSecret} from "./security.js";

export async function generateGemini(cfg, system, data) {
  if (!cfg.geminiKey) throw new ApiError(503,"KEY_MISSING","Set GEMINI_API_KEY in the root .env file.");
  if (possibleSecret(data.question || ""))
    throw new ApiError(400,"PRIVATE_INPUT","Remove possible credentials from the question.");
  const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent", {
    method:"POST", redirect:"error", signal:AbortSignal.timeout(45000),
    headers:{"Content-Type":"application/json","x-goog-api-key":cfg.geminiKey},
    body:JSON.stringify({
      systemInstruction:{parts:[{text:system}]},
      contents:[{role:"user",parts:[{text:JSON.stringify(data)}]}],
      generationConfig:{responseMimeType:"application/json",maxOutputTokens:4096}
    })
  });
  if (!response.ok) {
    const status=response.status;
    throw new ApiError(status===429?429:502,"GEMINI_ERROR",
      status===429?"Gemini quota reached. Wait before retrying. No paid fallback.":
      [400,401,403].includes(status)?"Gemini rejected the request. Check your key and project access.":
      "Gemini returned HTTP "+status+". Try again later.");
  }
  try {
    const candidate=(await response.json()).candidates[0];
    if(candidate.finishReason!=="STOP") throw Error();
    return JSON.parse(candidate.content.parts.filter(p=>!p.thought).map(p=>p.text).join(""));
  } catch {
    throw new ApiError(502,"INVALID_OUTPUT","Gemini did not return complete JSON. Try a smaller input.");
  }
}
