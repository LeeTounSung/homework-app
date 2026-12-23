export const isValidImageUrl = (url) => {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim().toLowerCase();
  if (!trimmed || trimmed === 'none' || trimmed === 'null' || trimmed === 'undefined' || trimmed === 'n/a' || trimmed === 'false') {
    return false;
  }
  return true;
};

const normalizeImageToBase64 = async (imageInput, mimeType = 'image/jpeg') => {
  if (!isValidImageUrl(imageInput)) return null;

  if (imageInput.startsWith('data:image/')) {
    return imageInput;
  }

  // If it's an HTTP/HTTPS URL (e.g. Google Drive image)
  if (imageInput.startsWith('http://') || imageInput.startsWith('https://')) {
    let targetUrl = imageInput;

    // Convert Google Drive links to direct lh3 CDN link
    if (imageInput.includes('drive.google.com') || imageInput.includes('googleusercontent.com')) {
      const match = imageInput.match(/[?&]id=([a-zA-Z0-9_-]+)/) ||
                    imageInput.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) ||
                    imageInput.match(/\/d\/([a-zA-Z0-9_-]+)/);
      if (match && match[1]) {
        targetUrl = `https://lh3.googleusercontent.com/d/${match[1]}`;
      }
    }

    // Try HTML Image element -> Canvas first (Google CDN allows CORS on lh3)
    try {
      const base64 = await new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'Anonymous';
        img.onload = () => {
          try {
            const canvas = document.createElement('canvas');
            canvas.width = Math.min(img.naturalWidth || img.width || 800, 1600);
            canvas.height = Math.min(img.naturalHeight || img.height || 600, 1600);
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            resolve(canvas.toDataURL('image/jpeg', 0.85));
          } catch (err) {
            reject(err);
          }
        };
        img.onerror = (e) => reject(new Error('Image failed to load on canvas'));
        img.src = targetUrl;
      });
      if (base64 && base64.startsWith('data:image/')) {
        return base64;
      }
    } catch (imgErr) {
      console.warn("Canvas conversion failed, attempting direct fetch:", imgErr);
    }

    // Direct fetch fallback
    try {
      const resp = await fetch(targetUrl);
      const blob = await resp.blob();
      return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result);
        reader.readAsDataURL(blob);
      });
    } catch (e) {
      console.warn("Direct fetch failed, falling back to raw targetUrl:", e);
      return targetUrl;
    }
  }

  return `data:${mimeType};base64,${imageInput}`;
};

const BUILTIN_DEEPSEEK_KEY = '';
const DEFAULT_DEEPSEEK_KEY = import.meta.env.VITE_DEEPSEEK_API_KEY || '';
const BUILTIN_OPENROUTER_KEY = '';
const DEFAULT_OPENROUTER_KEY = import.meta.env.VITE_OPENROUTER_API_KEY || '';
const GAS_GRADE_PROXY_URL = 'https://script.google.com/macros/s/AKfycbxHghqHrqQMU_lBa8tTlXqT0IYKuuSNT7J-apCXuZS8h7Aw0wwz81xPc1qOHm6jHfKP/exec';

export const callGasOcrProxy = async (prompt, imageInput = null, mimeType = 'image/jpeg') => {
  const fullDataUrl = imageInput ? await normalizeImageToBase64(imageInput, mimeType) : '';
  const resp = await fetch(GAS_GRADE_PROXY_URL, {
    method: 'POST',
    redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      action: 'ocrWithAI',
      prompt,
      base64Image: fullDataUrl || '',
      mimeType
    })
  });
  if (!resp.ok) {
    throw new Error(`서버 OCR 프록시 HTTP 오류 (${resp.status})`);
  }
  const data = await resp.json();
  if (!data || !data.success) {
    throw new Error(data?.error || '서버 AI 프록시 응답 실패 (Apps Script 권한 승인 및 키 설정을 확인하세요)');
  }
  return String(data.content || '');
};

const normalizeScannedQno = (raw) => {
  const s = String(raw ?? '').trim().replace(/\s+/g, '').replace(/번$/g, '');
  if (!s) return null;
  const hyphen = s.match(/^(\d+)-(\d+)$/);
  if (hyphen) {
    const a = String(parseInt(hyphen[1], 10));
    const bRaw = hyphen[2];
    const bNum = parseInt(bRaw, 10);
    if (!Number.isFinite(parseInt(a, 10)) || !Number.isFinite(bNum)) return null;
    const bPadded = bRaw.length >= 3 ? String(bNum).padStart(3, '0') : String(bNum);
    return `${a}-${bPadded}`;
  }
  const pure = s.match(/^0*(\d+)$/);
  if (pure) {
    const n = parseInt(pure[1], 10);
    if (!Number.isFinite(n) || n <= 0) return null;
    return String(n);
  }
  return null;
};

const compareNaturalQno = (a, b) => {
  const sa = String(a);
  const sb = String(b);
  const pa = sa.split('-').map(v => parseInt(v, 10));
  const pb = sb.split('-').map(v => parseInt(v, 10));
  if (Number.isFinite(pa[0]) && Number.isFinite(pb[0]) && pa[0] !== pb[0]) {
    return pa[0] - pb[0];
  }
  if (pa.length > 1 || pb.length > 1) {
    const a2 = Number.isFinite(pa[1]) ? pa[1] : 0;
    const b2 = Number.isFinite(pb[1]) ? pb[1] : 0;
    if (a2 !== b2) return a2 - b2;
  }
  return sa.localeCompare(sb, 'ko', { numeric: true });
};

const parseGradedJsonResponse = (rawText) => {
  let cleaned = String(rawText || '').trim();
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  let parsed = null;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const arrMatch = cleaned.match(/\[[\s\S]*\]/);
    if (arrMatch) {
      parsed = JSON.parse(arrMatch[0]);
    }
  }
  if (parsed && !Array.isArray(parsed) && Array.isArray(parsed.items)) {
    parsed = parsed.items;
  }
  return Array.isArray(parsed) ? parsed : [];
};

export const scanGradedWorkbookPages = async (
  pageDataUrls = [],
  { workbook = '', subject = '', onProgress = null } = {}
) => {
  const pages = Array.isArray(pageDataUrls) ? pageDataUrls.slice(0, 10) : [];
  const merged = new Map();
  const pageStats = [];

  for (let i = 0; i < pages.length; i++) {
    if (typeof onProgress === 'function') {
      onProgress({ current: i + 1, total: pages.length, status: 'scanning' });
    }
    const pageUrl = pages[i];
    const contextParts = [];
    if (workbook) contextParts.push(`교재: ${workbook}`);
    if (subject) contextParts.push(`과목: ${subject}`);
    const contextLine = contextParts.length > 0 ? `[${contextParts.join(' / ')}]\n` : '';
    const prompt = `${contextLine}이 사진은 이미 채점이 완료된 수학 문제집 페이지입니다.
인쇄된 각 문제 번호와 그 번호 주변의 채점 표시만 읽어서 맞음/틀림을 판별하세요.

판독 규칙:
1. 문제 번호 정규화: 앞자리 0을 제거한 숫자 문자열(예: "0173" -> "173", "173번" -> "173"). 단, "2-072" 같은 하이픈 번호는 "2-072" 그대로 유지.
2. 맞음("correct"): 번호 위/주변에 동그라미(○, O), 체크(✓, V) 표시가 있는 경우.
3. 틀림("incorrect"): 사선(/, ＼), 가위표(×, X), 세모(△), 별표(☆, ★), 빗금 표시가 있는 경우.
4. 채점 표시가 전혀 없는 미풀이 문제는 출력하지 마세요.
5. 설명 없이 순수 JSON 배열만 반환하세요.
예시: [{"qno":"173","status":"correct"},{"qno":"174","status":"incorrect"}]`;

    try {
      const content = await callGasOcrProxy(prompt, pageUrl, 'image/jpeg');
      const rows = parseGradedJsonResponse(content);
      let count = 0;
      for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        const normQno = normalizeScannedQno(row.qno ?? row.problemNumber ?? row.num);
        const st = String(row.status || '').trim().toLowerCase();
        if (!normQno) continue;
        if (st !== 'correct' && st !== 'incorrect') continue;
        const displayNumber = normQno;
        const problemNumber = /^\d+$/.test(normQno) ? parseInt(normQno, 10) : normQno;
        merged.set(normQno, {
          problemNumber,
          displayNumber,
          status: st
        });
        count += 1;
      }
      pageStats.push({ pageIndex: i, count, error: null });
    } catch (err) {
      pageStats.push({
        pageIndex: i,
        count: 0,
        error: err?.message || '페이지 판독 실패'
      });
    }
  }

  const items = Array.from(merged.values()).sort((a, b) =>
    compareNaturalQno(a.displayNumber, b.displayNumber)
  );
  if (typeof onProgress === 'function') {
    onProgress({ current: pages.length, total: pages.length, status: 'done' });
  }
  return { items, pageStats };
};

export const callDeepseekAPI = async (apiKey, prompt, base64Image = null, mimeType = 'image/jpeg', model = 'deepseek-v4-flash-vision-exp') => {
  const activeKey = (apiKey && apiKey.trim()) || '';
  if (!activeKey) {
    throw new Error('DeepSeek API 키가 설정되지 않았거나 삭제되었습니다. 호출을 차단합니다.');
  }

  const selectedModel = (model ? String(model).trim() : '') || 'deepseek-v4-flash-vision-exp';
  const url = 'https://api.deepseek.com/chat/completions';

  let messages = [];

  if (base64Image) {
    const fullDataUrl = await normalizeImageToBase64(base64Image, mimeType);

    messages.push({
      role: 'user',
      content: [
        { type: 'text', text: prompt },
        {
          type: 'image_url',
          image_url: {
            url: fullDataUrl
          }
        }
      ]
    });
  } else {
    messages.push({
      role: 'user',
      content: prompt
    });
  }

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${activeKey}`
    },
    body: JSON.stringify({
      model: selectedModel,
      messages: messages,
      temperature: 0.2,
      max_tokens: 1000
    })
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error?.message || `DeepSeek API 호출 실패 (HTTP ${response.status})`);
  }

  const data = await response.json();
  if (data.choices && data.choices.length > 0 && data.choices[0].message) {
    return data.choices[0].message.content;
  }

  return '응답을 생성하지 못했습니다.';
};

export const callOpenRouterGeminiVision = async (openrouterKey, prompt, base64Image = null, mimeType = 'image/jpeg') => {
  const activeKey = (openrouterKey && openrouterKey.trim()) || '';
  if (!activeKey) {
    throw new Error('OpenRouter API 키가 설정되지 않았거나 삭제되었습니다. 호출을 차단합니다.');
  }

  let content = [{ type: 'text', text: prompt }];

  if (base64Image) {
    const fullDataUrl = await normalizeImageToBase64(base64Image, mimeType);
    content.push({
      type: 'image_url',
      image_url: { url: fullDataUrl }
    });
  }

  const visionModels = [
    'google/gemini-2.5-flash-lite',
    'qwen/qwen3-vl-30b-a3b-instruct'
  ];

  let lastErr = null;
  for (const modelId of visionModels) {
    try {
      const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${activeKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://leetounsung.github.io/homework-app/',
          'X-Title': 'Homework App Handwriting LaTeX OCR'
        },
        body: JSON.stringify({
          model: modelId,
          messages: [{ role: 'user', content: content }],
          temperature: 0.0,
          max_tokens: 1000
        })
      });

      if (!response.ok) {
        const errText = await response.text();
        lastErr = new Error(`OpenRouter Vision API 오류 (${modelId}, HTTP ${response.status}): ${errText}`);
        continue;
      }

      const data = await response.json();
      const out = data.choices?.[0]?.message?.content || '';
      if (out.trim()) return out;
    } catch (e) {
      lastErr = e;
    }
  }

  throw lastErr || new Error('OpenRouter Vision OCR 호출에 실패했습니다.');
};

export const callGeminiAPI = async (apiKey, prompt, base64Image = null, mimeType = 'image/jpeg') => {
  const activeKey = (apiKey && apiKey.trim()) || '';
  if (!activeKey) {
    throw new Error('Gemini API 키가 설정되지 않았거나 삭제되었습니다. 호출을 차단합니다.');
  }

  const models = [
    'gemini-2.5-flash-lite',
    'gemini-2.0-flash-lite',
    'gemini-2.0-flash-lite-preview-02-05',
    'gemini-2.5-flash',
    'gemini-2.0-flash',
    'gemini-1.5-flash-latest',
    'gemini-1.5-flash',
    'gemini-1.5-pro'
  ];

  let contents = [];
  
  if (base64Image) {
    const fullDataUrl = await normalizeImageToBase64(base64Image, mimeType);
    let base64Data = fullDataUrl;
    if (base64Data && base64Data.startsWith('data:')) {
      const parts = base64Data.split(',');
      base64Data = parts[1];
    }

    if (base64Data && !base64Data.startsWith('http')) {
      contents.push({
        role: 'user',
        parts: [
          { text: prompt },
          {
            inlineData: {
              mimeType: mimeType,
              data: base64Data
            }
          }
        ]
      });
    } else {
      contents.push({
        role: 'user',
        parts: [{ text: `${prompt}\n\n[문제 및 풀이 이미지 링크: ${fullDataUrl}]` }]
      });
    }
  } else {
    contents.push({
      role: 'user',
      parts: [{ text: prompt }]
    });
  }

  let lastError = null;

  for (const model of models) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${activeKey}`;
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          contents: contents,
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: 800,
          }
        })
      });

      if (response.ok) {
        const data = await response.json();
        if (data.candidates && data.candidates.length > 0 && data.candidates[0].content?.parts?.length > 0) {
          return data.candidates[0].content.parts[0].text;
        }
      } else {
        const errData = await response.json();
        lastError = new Error(errData.error?.message || `HTTP ${response.status}`);
      }
    } catch (e) {
      lastError = e;
    }
  }

  throw lastError || new Error('사용 가능한 Gemini 모델을 찾을 수 없습니다.');
};

const DEFAULT_META_KEY = import.meta.env.VITE_META_API_KEY || '';

export const callMetaMuseSparkAPI = async (apiKey, prompt, base64Image = null, mimeType = 'image/jpeg', model = 'muse-spark-1.3-contributor') => {
  const activeKey = apiKey ? apiKey.trim() : '';
  if (!activeKey) {
    throw new Error('Meta Muse Spark API 키가 설정되지 않았거나 삭제되었습니다. 호출을 차단합니다.');
  }

  const url = 'https://api.meta.ai/v1/chat/completions';
  const selectedModel = model || 'muse-spark-1.3-contributor';

  let messages = [];

  if (base64Image) {
    const fullDataUrl = await normalizeImageToBase64(base64Image, mimeType);
    messages.push({
      role: 'user',
      content: [
        {
          type: 'text',
          text: prompt
        },
        {
          type: 'image_url',
          image_url: {
            url: fullDataUrl
          }
        }
      ]
    });
  } else {
    messages.push({
      role: 'user',
      content: prompt
    });
  }

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${activeKey.trim()}`
    },
    body: JSON.stringify({
      model: selectedModel,
      messages: messages,
      temperature: 0.1,
      max_tokens: 1000
    })
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error?.message || `Meta Muse Spark API 호출 실패 (HTTP ${response.status})`);
  }

  const data = await response.json();
  if (data.choices && data.choices.length > 0 && data.choices[0].message) {
    return data.choices[0].message.content;
  }

  return '응답을 생성하지 못했습니다.';
};

export const callAIAPI = async (aiConfig, prompt, base64Image = null, mimeType = 'image/jpeg', extraMeta = {}) => {
  // If aiConfig is passed as an object: { provider, geminiApiKey, deepseekApiKey, deepseekModel, musesparkApiKey, musesparkModel, openrouterApiKey }
  if (typeof aiConfig === 'object' && aiConfig !== null) {
    const { provider, geminiApiKey, deepseekApiKey, deepseekModel, musesparkApiKey, musesparkModel, openrouterApiKey, openrouterModel } = aiConfig;
    if (provider === 'jev' || provider === 'typesafe-jev') {
      const { correctAns, studentAns, skipJevEquivalence } = extraMeta || {};
      const activeOrKey = (openrouterApiKey && openrouterApiKey.trim()) || DEFAULT_OPENROUTER_KEY || '';
      const validImage = isValidImageUrl(base64Image) ? base64Image : null;

      if (!skipJevEquivalence && correctAns !== null && correctAns !== undefined && String(correctAns).trim() !== '' && studentAns !== null && studentAns !== undefined && String(studentAns).trim() !== '') {
        return await checkMathEquivalenceWithAI(aiConfig, correctAns, studentAns);
      }

      let lastErr = null;
      // If image is present and correctAns is present, try vision OCR to extract answer then run d1.3-ultra
      if (validImage && correctAns !== null && correctAns !== undefined && String(correctAns).trim() !== '') {
        let extracted = '';
        try {
          extracted = await extractStudentMathToLatex(geminiApiKey, validImage, activeOrKey, { correctAns });
        } catch (e) {
          lastErr = e;
          console.warn('Vision OCR extraction failed:', e);
        }
        if (extracted) {
          return await checkMathEquivalenceWithAI(aiConfig, correctAns, extracted);
        }
      }
      // Fallback to OpenRouter Gemini Vision, DeepSeek, direct Gemini, or GAS Server Proxy
      if (activeOrKey) {
        try {
          return await callOpenRouterGeminiVision(activeOrKey, prompt, validImage, mimeType);
        } catch (e) {
          lastErr = e;
          console.warn('OpenRouter vision/chat fallback failed:', e);
        }
      }
      if (deepseekApiKey && deepseekApiKey.trim()) {
        return await callDeepseekAPI(deepseekApiKey, prompt, validImage, mimeType, deepseekModel);
      } else if (geminiApiKey && geminiApiKey.trim()) {
        return await callGeminiAPI(geminiApiKey, prompt, validImage, mimeType);
      }
      // GAS Server Proxy fallback for student phones with no local keys
      try {
        return await callGasOcrProxy(prompt, validImage, mimeType);
      } catch (proxyErr) {
        lastErr = proxyErr;
      }
      if (lastErr) {
        throw lastErr;
      }
      throw new Error('AI 자동 채점을 위한 서버 프록시 또는 API 키 연결에 실패했습니다.');
    } else if (provider === 'musespark' || provider === 'meta') {
      if (!musesparkApiKey || !musesparkApiKey.trim()) {
        throw new Error('Meta Muse Spark API 키가 설정되지 않았거나 삭제되었습니다. 호출을 차단합니다.');
      }
      return await callMetaMuseSparkAPI(musesparkApiKey, prompt, base64Image, mimeType, musesparkModel);
    } else if (provider === 'deepseek') {
      return await callDeepseekAPI(deepseekApiKey, prompt, base64Image, mimeType, deepseekModel);
    } else {
      return await callGeminiAPI(geminiApiKey, prompt, base64Image, mimeType);
    }
  }

  // If a raw string key is passed
  if (typeof aiConfig === 'string') {
    // If it looks like a deepseek key or caller wants deepseek
    if (aiConfig.startsWith('sk-')) {
      try {
        return await callDeepseekAPI(aiConfig, prompt, base64Image, mimeType);
      } catch (err) {
        return await callGeminiAPI(aiConfig, prompt, base64Image, mimeType);
      }
    }
    return await callGeminiAPI(aiConfig, prompt, base64Image, mimeType);
  }

  throw new Error('AI API 설정(키)이 올바르지 않습니다.');
};

export const analyzeProblemSubmission = async (aiConfig, problemDesc, base64Image, customDetails = '') => {
  let prompt = `당신은 친절하고 꼼꼼한 수학 선생님입니다. 
학생이 수학 문제에 대해 작성한 풀이 과정(또는 사진)을 보고 피드백을 작성해주세요.
사진이 첨부되었다면 수식과 글씨를 주의 깊게 읽어주세요.

요청사항:
1. 풀이 과정에서 논리적 오류나 계산 실수가 있는지 찾아주세요.
2. 잘한 점이 있다면 칭찬해주세요.
3. 정답을 직접적으로 알려주기보다는 스스로 고칠 수 있도록 힌트와 조언 위주로 설명해주세요.
4. 존댓말로 다정하게 작성해주세요.`;

  if (customDetails.trim()) {
    prompt += `\n\n[원장님(선생님)의 추가 요청사항/세부사항]\n${customDetails}`;
  }

  return await callAIAPI(aiConfig, prompt, base64Image);
};

export const solveProblemWithAI = async (aiConfig, problemStatement, problemImage = null) => {
  const prompt = `당신은 대한민국 최고 수준의 고등 수학 전문 강사입니다.
제시된 고등학교 수학 문제를 정확하고 신속하게 풀고, 학생 채점용 기준 정답을 도출해주세요.

[문제]
${problemStatement || '첨부된 문제 이미지를 풀이해주세요.'}

출력 규칙:
1. 복잡한 풀이 과정이나 설명은 일절 작성하지 마십시오.
2. 오직 학생 답안과 직접 비교할 수 있는 최종 정답 값만 간결하게 한 줄로 출력하십시오.
- 객관식의 경우: 1, 2, 3, 4, 5 중 선지 번호 하나만 출력 (예: 5)
- 단답형 숫자의 경우: 계산된 최종 숫자만 출력 (예: 51, -12)
- 분수/수식/서술형의 경우: 표준 LaTeX 수식 형태로 출력 (예: \\frac{9}{4}, 2(x+1)(y+2), x^2 - 4x + 3)`;

  const response = await callAIAPI(aiConfig, prompt, problemImage);
  if (!response) return '';

  let clean = response.trim().replace(/^`+|`+$/g, '').trim();
  clean = clean.replace(/^\$+|\$+$/g, '').trim();
  const firstLine = clean.split('\n')[0].replace(/^정답:\s*/, '').trim();
  return firstLine;
};

export const callGeminiVisionToLatex = async (imageInput, geminiKey = '', openrouterKey = '') => {
  const activeGeminiKey = (geminiKey && geminiKey.trim()) || '';
  const activeOrKey = (openrouterKey && openrouterKey.trim()) || '';

  const prompt = `당신은 수학 손글씨를 그대로 LaTeX로 옮기는 순수 OCR 변환기입니다.
[절대 금지] 문제를 직접 풀거나, 학생의 틀린 계산을 고치거나, 답을 추측하지 마세요!
오직 이미지에 적힌 학생의 손글씨 수식/숫자/답안 **그대로**만 순수 LaTeX 한 줄로 전사하세요.
규칙:
1. 설명, 인사말, 마크다운 코드블록(\`\`\`), $ 기호는 일절 붙이지 마세요.
2. 예시: 4, -12, \\frac{9}{4}, x^2 - 4x + 3, 2\\sqrt{3}, 4\\pi 등
3. 학생이 틀린 식이나 틀린 숫자를 적었더라도 절대 수정하지 말고 적힌 그대로 LaTeX 문자열 한 줄만 출력하세요.`;

  // 1. Try Direct Google Gemini API first if a key is provided
  if (activeGeminiKey) {
    try {
      const fullDataUrl = await normalizeImageToBase64(imageInput);
      let base64Data = fullDataUrl;
      if (base64Data && base64Data.startsWith('data:')) {
        const parts = base64Data.split(',');
        base64Data = parts[1];
      }

      const models = [
        'gemini-2.5-flash-lite',
        'gemini-2.0-flash-lite',
        'gemini-2.5-flash',
        'gemini-1.5-flash'
      ];

      for (const model of models) {
        try {
          const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${activeGeminiKey.trim()}`;
          const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{
                role: 'user',
                parts: [
                  { text: prompt },
                  { inlineData: { mimeType: 'image/jpeg', data: base64Data } }
                ]
              }],
              generationConfig: {
                temperature: 0.1,
                maxOutputTokens: 120
              }
            })
          });

          if (response.ok) {
            const data = await response.json();
            const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
            const clean = text.replace(/^`+|`+$/g, '').replace(/^\$+|\$+$/g, '').trim();
            if (clean) return clean;
          }
        } catch (e) {
          // continue fallback
        }
      }
    } catch (directErr) {
      console.warn("Direct Google Gemini API failed, falling back to OpenRouter Gemini:", directErr);
    }
  }

  // 2. OpenRouter Gemini 2.5 Flash-Lite (Google official model via OpenRouter)
  if (activeOrKey) {
    try {
      const rawContent = await callOpenRouterGeminiVision(activeOrKey, prompt, imageInput, 'image/jpeg');
      const clean = rawContent.replace(/```latex/gi, '').replace(/```/g, '').replace(/^\$+|\$+$/g, '').trim();
      if (clean) return clean;
    } catch (orErr) {
      console.warn('Local OpenRouter OCR failed, falling back to GAS server proxy:', orErr);
    }
  }

  // 3. GAS Server Proxy (works on all student devices without local API keys!)
  const proxyRaw = await callGasOcrProxy(prompt, imageInput, 'image/jpeg');
  const cleanProxy = proxyRaw.replace(/```latex/gi, '').replace(/```/g, '').replace(/^\$+|\$+$/g, '').trim();
  if (cleanProxy) return cleanProxy;

  throw new Error('필기 수식 인식에 실패했습니다.');
};

export const callJevVisionToMath = async (imageInput, openrouterKey = '', correctAns = null) => {
  const activeKey = (openrouterKey && openrouterKey.trim()) || DEFAULT_OPENROUTER_KEY || '';
  if (!activeKey) {
    throw new Error('TypeSafe Jev API 키(OpenRouter)가 설정되지 않았습니다.');
  }

  const fullDataUrl = await normalizeImageToBase64(imageInput);
  const url = 'https://openrouter.ai/api/alpha/decisions';

  let stateInstructions = 'Analyze the handwritten student math solution in the attached image. Identify what answer, number, or option the student chose or wrote.';
  if (correctAns) {
    stateInstructions += ` The official answer key for this question is: ${correctAns}. Note: Korean words for mathematical terms (e.g., '파이'/'원주율' = π, '루트' = √, '세타' = θ, '3분의 10파이' = 10π/3, '마이너스' = -) are completely equivalent to their standard math symbols.`;
  }

  const questions = {
    choice_number: {
      type: 'choice',
      instructions: 'If the student wrote or circled an objective option number (1, 2, 3, 4, 5, or ①~⑤), select that number. If the student wrote a multi-digit number, sign, or fraction/formula, select "formula".',
      criteria: {
        '1': 'Choice 1 or ①',
        '2': 'Choice 2 or ②',
        '3': 'Choice 3 or ③',
        '4': 'Choice 4 or ④',
        '5': 'Choice 5 or ⑤',
        'formula': 'Mathematical formula, fraction, expression, negative number, or multi-digit integer'
      }
    }
  };

  if (correctAns) {
    questions.matches_key = {
      type: 'noul',
      instructions: `Probability that the handwritten answer in the image is mathematically equal or equivalent to the official key [${correctAns}] (including Korean math terminology like '파이'=π, '루트'=√, '3분의 10파이'=10π/3).`,
      criteria: {
        true: `Handwritten answer matches ${correctAns}`,
        false: `Handwritten answer differs from ${correctAns}`
      }
    };
  }

  const payload = {
    model: 'liquid/d1.3-ultra',
    state: [
      stateInstructions,
      { type: 'image_url', image_url: { url: fullDataUrl } }
    ],
    questions
  };

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${activeKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': 'https://leetounsung.github.io/homework-app/',
      'X-Title': 'Liquid d1.3-ultra Handwriting Math Recognition'
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Jev 1.14 Vision API 실패 (HTTP ${response.status}): ${errText}`);
  }

  const data = await response.json();
  const answers = data.answers || data.decisions || {};
  const choice = answers.choice_number?.choice;
  const matchesKeyNoul = answers.matches_key?.noul;

  if (choice && ['1', '2', '3', '4', '5'].includes(choice)) {
    return choice;
  }

  if (correctAns && matchesKeyNoul !== undefined && matchesKeyNoul >= 0.85) {
    return correctAns;
  }

  return null;
};

export const extractStudentMathToLatex = async (geminiKey, imageInput, openrouterKey = '', options = {}) => {
  const activeOrKey = (openrouterKey && openrouterKey.trim()) || DEFAULT_OPENROUTER_KEY || '';
  const activeGeminiKey = (geminiKey && geminiKey.trim()) || '';

  // 손글씨 → 순수 LaTeX OCR 직행 (google/gemini-3.5-flash-lite → qwen3-vl-30b-a3b-instruct, 문제 풀이 금지)
  return await callGeminiVisionToLatex(imageInput, activeGeminiKey, activeOrKey);
};

export const callTypeSafeJevDecisions = async (openrouterKey, correctAnswer, studentAnswer, model = 'liquid/d1.3-ultra', imageInput = null) => {
  const activeKey = (openrouterKey && openrouterKey.trim()) || DEFAULT_OPENROUTER_KEY || '';
  if (!activeKey) {
    throw new Error('TypeSafe Jev API 키(OpenRouter)가 설정되지 않았거나 삭제되었습니다. 호출을 차단합니다.');
  }

  const selectedModel = model || 'liquid/d1.3-ultra';
  const url = 'https://openrouter.ai/api/alpha/decisions';

  let statePayload = `[Math Equivalence Verification Task]\nStudent Answer: ${studentAnswer}\nOfficial Answer Key: ${correctAnswer}\nEvaluate if student answer is mathematically equivalent to the official key, accounting for Korean mathematical terms and natural phrasing (e.g., '파이'/'원주율'=π, '루트'=√, '세타'=θ, '3분의 10파이'=10π/3, '마이너스'='-', '도'=°, '각C'=∠C, '선분 AB'=AB, '1번 그리고 5번'='1, 5', omitting sub-question labels like '(1) ... (2) ...'), or matches the correct multiple-choice option number (1~5 or ①~⑤).`;
  if (imageInput) {
    let imgUrl = imageInput;
    if (!imgUrl.startsWith('data:') && !imgUrl.startsWith('http')) {
      imgUrl = `data:image/jpeg;base64,${imgUrl}`;
    }
    statePayload = [
      statePayload,
      { type: "image_url", image_url: { url: imgUrl } }
    ];
  }

  const payload = {
    model: selectedModel,
    state: statePayload,
    questions: {
      is_equivalent: {
        type: 'choice',
        instructions: 'Determine whether the student answer is mathematically equivalent to the official key (including Korean math expressions like 파이, 루트, 세타, ~분의 ~) or is the correct choice number.',
        criteria: {
          EQUIVALENT: 'The student answer is mathematically identical, numerically equal, algebraically equivalent (including Korean math words like 파이=π, 루트=√, 3분의 10파이=10π/3), or is the matching multiple choice option number (1~5 or ①~⑤).',
          DIFFERENT: 'The student answer is mathematically different in value, sign, or wrong option number.'
        }
      },
      score: {
        type: 'score',
        instructions: 'Rate the correctness score out of 10 points based on mathematical equivalence.',
        criteria: ['0', '2', '4', '6', '8', '10']
      },
      confidence_noul: {
        type: 'noul',
        instructions: 'Probability that the student answer is correct and equivalent to the key.',
        criteria: {
          true: 'Student answer is mathematically correct and matches key.',
          false: 'Student answer is incorrect or different from key.'
        }
      }
    }
  };

  const startTime = Date.now();
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${activeKey.trim()}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': 'https://leetounsung.github.io/homework-app/',
      'X-Title': 'TypeSafe Jev Homework Grader'
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Jev 1.14 Decisions API 실패 (HTTP ${response.status}): ${errText}`);
  }

  const data = await response.json();
  const durationMs = Date.now() - startTime;
  
  const answers = data.answers || data.decisions || {};
  const choice = answers.is_equivalent?.choice;
  const confidence = answers.is_equivalent?.confidence ?? 1;
  const noul = answers.confidence_noul?.noul ?? (choice === 'EQUIVALENT' ? 1.0 : 0.0);
  
  // Score interpretation
  let finalScore = choice === 'EQUIVALENT' ? 10 : 0;
  if (answers.score?.score !== undefined) {
    const rawScore = answers.score.score; // 0..5 index scale
    finalScore = Math.min(10, Math.max(0, Math.round((rawScore / 5) * 10)));
  }

  const isEquivalent = choice === 'EQUIVALENT' || noul >= 0.8;
  const cost = data.usage?.cost || 0.000015;

  return {
    success: true,
    isEquivalent,
    choice,
    score: finalScore,
    noul,
    confidence,
    durationMs,
    cost,
    model: data.model || selectedModel,
    provider: data.provider || 'TypeSafe'
  };
};

export const testJevConnection = async (apiKey, model = 'liquid/d1.3-ultra') => {
  const activeKey = (apiKey && apiKey.trim()) || DEFAULT_OPENROUTER_KEY || '';
  if (!activeKey) {
    throw new Error('OpenRouter API 키가 설정되지 않았습니다.');
  }
  const res = await callTypeSafeJevDecisions(activeKey, '2', '2', model);
  return {
    success: res.isEquivalent,
    durationMs: res.durationMs,
    cost: res.cost,
    model: res.model,
    provider: res.provider,
    noul: res.noul
  };
};

export const normalizeKoreanMath = (str) => {
  if (str === null || str === undefined) return '';
  let s = String(str).trim();

  // 0. 스마트 따옴표/프라임 및 전각 문장부호 정규화
  s = s.replace(/[’‘′`]/g, "'").replace(/：/g, ':').replace(/，/g, ',');

  // 1. 소문항 번호 접두어 제거: (1), (2), ⑴, ⑵ 등 (다중 소문항 답안 비교용)
  s = s.replace(/\(\s*\d+\s*\)\s*/g, '');

  // 1.5 원문자 및 번호 기호: ①~⑤, ❶~❺, ⑴~⑸
  const circledMap = {
    '①': '1', '②': '2', '③': '3', '④': '4', '⑤': '5',
    '❶': '1', '❷': '2', '❸': '3', '❹': '4', '❺': '5',
    '⑴': '1', '⑵': '2', '⑶': '3', '⑷': '4', '⑸': '5'
  };
  s = s.replace(/[①②③④⑤❶❷❸❹❺⑴⑵⑶⑷⑸]/g, ch => circledMap[ch] || ch);

  // 1.6 나열 접속사 및 번호 접미어 정규화 ('1번 그리고 5 번' -> '1, 5')
  s = s.replace(/\s*(?:그리고|및)\s*/g, ',');
  s = s.replace(/(\d+)\s*번(?=\s*(?:$|[,/]))/g, '$1');

  // 1.7 기하/각도 자연어 표기 정규화 ('40 도' -> '40°', '각C'' -> '∠C'', 'B'C'선분' -> 'B'C'')
  s = s.replace(/(\d+)\s*도(?=\s*(?:$|[,/]))/g, '$1°');
  s = s.replace(/각\s*([a-zA-Z])/g, '∠$1');
  s = s.replace(/삼각형\s*([a-zA-Z])/g, '△$1');
  s = s.replace(/선분\s*([a-zA-Z'])/g, '$1');
  s = s.replace(/([a-zA-Z']+)\s*선분/g, '$1');

  // 2. 한글 분수 표현: '3분의 10파이' -> '10파이/3', '2분의 루트3' -> '루트3/2'
  s = s.replace(/([0-9a-zA-Z가-힣\\_^{}]+)\s*분의\s*([0-9a-zA-Z가-힣\\_^{}]+)/g, '$2/$1');

  // 2.5 LaTeX 부가 기호 정리 (\left, \right, \cdot, \times)
  s = s.replace(/\\(?:left|right)/g, '');
  s = s.replace(/\\(?:cdot|times)/g, '*');

  // 3. 한글 기호 및 영문/유니코드 기호 변환
  // 원주율: π, 파이, 원주율, 파 -> \pi, pi -> \pi
  s = s.replace(/π/g, '\\pi');
  s = s.replace(/(?:원주율|파이)/g, '\\pi');
  s = s.replace(/(?<=[0-9\/\*\+\-\(\)])\s*파(?![a-zA-Z0-9가-힣])/g, '\\pi');
  s = s.replace(/(?<![a-zA-Z\\])pi(?![a-zA-Z])/gi, '\\pi');

  // 제곱근: 루트, 근호 -> \sqrt
  s = s.replace(/루트\s*\{?([0-9a-zA-Z]+)\}?/g, '\\sqrt{$1}');
  s = s.replace(/(?:루트|근호)/g, '\\sqrt');

  // 그리스 문자 및 삼각함수, 로그, 부호
  s = s.replace(/(?:세타|씨타)/g, '\\theta');
  s = s.replace(/(?:플러스마이너스|플마|풀마)/g, '\\pm');
  s = s.replace(/마이너스\s*/g, '-');
  s = s.replace(/플러스\s*/g, '+');
  s = s.replace(/사인/g, '\\sin ');
  s = s.replace(/코사인/g, '\\cos ');
  s = s.replace(/탄젠트/g, '\\tan ');
  s = s.replace(/로그/g, '\\log ');
  s = s.replace(/오메가/g, '\\omega');

  // 4. LaTeX 표기 정규화: 중첩 중괄호를 지원하는 \frac 및 \dfrac 풀기 (\frac{a}{b} -> a/b)
  function unpackFrac(input) {
    let res = '';
    let i = 0;
    while (i < input.length) {
      const match = input.slice(i).match(/^\\+(?:frac|dfrac)/);
      if (match) {
        let p = i + match[0].length;
        while (p < input.length && /\s/.test(input[p])) p++;
        if (input[p] === '{') {
          let depth1 = 0, start1 = p + 1, end1 = -1;
          for (let j = p; j < input.length; j++) {
            if (input[j] === '{') depth1++;
            else if (input[j] === '}') {
              depth1--;
              if (depth1 === 0) { end1 = j; break; }
            }
          }
          if (end1 !== -1) {
            let p2 = end1 + 1;
            while (p2 < input.length && /\s/.test(input[p2])) p2++;
            if (input[p2] === '{') {
              let depth2 = 0, start2 = p2 + 1, end2 = -1;
              for (let j = p2; j < input.length; j++) {
                if (input[j] === '{') depth2++;
                else if (input[j] === '}') {
                  depth2--;
                  if (depth2 === 0) { end2 = j; break; }
                }
              }
              if (end2 !== -1) {
                const num = unpackFrac(input.slice(start1, end1));
                const den = unpackFrac(input.slice(start2, end2));
                res += `${num}/${den}`;
                i = end2 + 1;
                continue;
              }
            }
          }
        }
      }
      res += input[i];
      i++;
    }
    return res;
  }

  s = unpackFrac(s);

  // 5. 곱셈 및 계수/상수 위치 정규화: 10/3\pi -> 10\pi/3, 1/2\pi -> \pi/2
  s = s.replace(/(\d)\s*\*\s*([a-zA-Z\\])/g, '$1$2');
  s = s.replace(/([a-zA-Z\\])\s*\*\s*(\d)/g, '$1$2');
  s = s.replace(/(\d+)\/(\d+)\s*\\pi/g, '$1\\pi/$2');
  s = s.replace(/(\d+)\/(\d+)\s*\*\s*\\pi/g, '$1\\pi/$2');
  s = s.replace(/1\\pi\/(\d+)/g, '\\pi/$1');
  s = s.replace(/\\pi\s*\/\s*(\d+)/g, '\\pi/$1');

  // 6. 공백 및 번호 표기 제거, 소문자화
  s = s.replace(/\s+/g, '').replace(/번$/, '').toLowerCase();

  return s;
};

export const normalizeChoiceNumber = (str) => {
  if (str === null || str === undefined) return '';
  let s = String(str).trim();
  const circledMap = {
    '①': '1', '②': '2', '③': '3', '④': '4', '⑤': '5',
    '❶': '1', '❷': '2', '❸': '3', '❹': '4', '❺': '5',
    '⑴': '1', '⑵': '2', '⑶': '3', '⑷': '4', '⑸': '5'
  };
  s = s.replace(/[①②③④⑤❶❷❸❹❺⑴⑵⑶⑷⑸]/g, ch => circledMap[ch] || ch);
  const m = s.match(/^([1-5])\s*(?:번|\.)?$/);
  if (m) return m[1];
  return s.trim();
};

export const checkMathEquivalenceWithAI = async (aiConfig, correctAnswer, studentAnswer) => {
  const rawKey = String(correctAnswer || '').trim();
  const rawStudent = String(studentAnswer || '').trim();

  // Normalize backslashes (JSON-escaped \\frac -> \frac) and spaces
  const cleanKey = rawKey.replace(/\\\\+/g, '\\').replace(/\s+/g, ' ').trim();
  const cleanStudent = rawStudent.replace(/\\\\+/g, '\\').replace(/\s+/g, ' ').trim();

  // FAST-PATH 0A: Exact string match or Korean Math normalization match (0 tokens, 0ms)
  const normMathKey = normalizeKoreanMath(cleanKey);
  const normMathStudent = normalizeKoreanMath(cleanStudent);
  if (normMathKey && normMathStudent && normMathKey === normMathStudent) {
    return `[채점 결과]
⭕ 정답

[⚡ 즉시 일치 판정 (한글 수식/기호 정규화)]
- 공식 정답: ${correctAnswer}
- 학생 답안: ${studentAnswer}
- 동치 판정: 완전 일치 (EXACT_MATCH)
- 획득 점수: 10점 / 10점 (일치 확률: 100%)
- 검정 속도: 0ms (0비용)`;
  }

  // FAST-PATH 0B: Multiple Choice Number Match (1~5 or ①~⑤ or 3번)
  const normKey = normalizeChoiceNumber(cleanKey);
  const normStudent = normalizeChoiceNumber(cleanStudent);
  const validChoices = ['1', '2', '3', '4', '5'];

  if (validChoices.includes(normKey) && validChoices.includes(normStudent)) {
    if (normKey === normStudent) {
      return `[채점 결과]
⭕ 정답

[⚡ 객관식 정답 판정]
- 공식 정답: ${correctAnswer} (${normKey}번)
- 학생 답안: ${studentAnswer} (${normStudent}번)
- 동치 판정: 선택지 일치 (EQUIVALENT)
- 획득 점수: 10점 / 10점 (일치 확률: 100%)
- 검정 속도: 0ms (0비용)`;
    } else {
      return `[채점 결과]
❌ 오답

[⚡ 객관식 오답 판정]
- 공식 정답: ${correctAnswer} (${normKey}번)
- 학생 답안: ${studentAnswer} (${normStudent}번)
- 동치 판정: 선택지 불일치 (DIFFERENT)
- 획득 점수: 0점 / 10점
- 검정 속도: 0ms (0비용)`;
    }
  }

  // FAST-PATH 1: Try Liquid d1.3-ultra Decisions API (direct if key exists, otherwise via GAS server proxy)
  const orKey = ((typeof aiConfig === 'object' && aiConfig?.openrouterApiKey) || DEFAULT_OPENROUTER_KEY || '').trim();
  const orModel = (typeof aiConfig === 'object' && aiConfig?.openrouterModel) || 'liquid/d1.3-ultra';

  const formatJevVerdict = (jevRes, viaLabel = '') => {
    const probPercent = Math.round((jevRes.noul ?? (jevRes.isEquivalent ? 1 : 0)) * 100);
    const costUsd = (jevRes.cost || 0.000015).toFixed(6);
    const tag = viaLabel ? ` (${viaLabel})` : '';
    if (jevRes.isEquivalent) {
      return `[채점 결과]
⭕ 정답

[⚡ Liquid d1.3-ultra 검정 판정${tag}]
- 공식 정답: ${correctAnswer}
- 학생 답안: ${studentAnswer}
- 동치 판정: 완벽한 수학적 동치 (EQUIVALENT)
- 획득 점수: ${jevRes.score}점 / 10점 (일치 확률: ${probPercent}%)
- 검정 속도: ${jevRes.durationMs || 0}ms (추론 비용: $${costUsd})`;
    }
    return `[채점 결과]
❌ 오답

[⚡ Liquid d1.3-ultra 검정 판정${tag}]
- 공식 정답: ${correctAnswer}
- 학생 답안: ${studentAnswer}
- 동치 판정: 불일치 (DIFFERENT)
- 획득 점수: ${jevRes.score}점 / 10점 (일치 확률: ${probPercent}%)
- 검정 속도: ${jevRes.durationMs || 0}ms (추론 비용: $${costUsd})`;
  };

  if (orKey) {
    try {
      const jevRes = await callTypeSafeJevDecisions(orKey, correctAnswer, studentAnswer, orModel);
      return formatJevVerdict(jevRes);
    } catch (jevErr) {
      console.warn("Jev 1.14 Decisions API 직접 호출 실패, GAS 프록시로 폴백:", jevErr);
    }
  }

  // FAST-PATH 1B: GAS Server Proxy (works on all student devices without exposing API key)
  try {
    const t0 = Date.now();
    const proxyRes = await fetch(GAS_GRADE_PROXY_URL, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'gradeWithAI',
        model: orModel,
        correctAnswer,
        studentAnswer
      })
    });
    if (proxyRes.ok) {
      const proxyJson = await proxyRes.json();
      if (proxyJson && proxyJson.success) {
        proxyJson.durationMs = Date.now() - t0;
        return formatJevVerdict(proxyJson, '서버 프록시');
      }
    }
  } catch (proxyErr) {
    console.warn("GAS AI 채점 프록시 호출 실패:", proxyErr);
  }

  // FALLBACK 2: Standard LLM call
  const prompt = `당신은 엄밀한 고등수학 정답 판정관입니다.
선생님이 사전에 지정한 [공식 정답]과 학생이 제출한 [학생 답안]이 수학적으로 동치(동일한 의미와 값)인지 판정해주세요.

[공식 정답]: ${correctAnswer}
[학생 답안]: ${studentAnswer}

판정 기준:
1. 분수와 소수 (예: 9/4와 2.25), 약분 전후, 인수분해형과 전개형 (예: 2(x+1)과 2x+2), 항의 순서 교환 (예: 3+x와 x+3), LaTeX 표기법 차이(예: \\frac{9}{4}와 9/4, \\pm 등) 등 표현 형태가 달라도 수학적으로 완전히 같은 식이나 값이면 반드시 "⭕ 정답"으로 판정하십시오.
2. 한글 수식 표기(예: '파이' 또는 '원주율' = \\pi, '루트3' = \\sqrt{3}, '세타' = \\theta, '3분의 10파이' = \\frac{10}{3}\\pi, '마이너스' = '-', '플마' = \\pm 등)도 수학 기호와 완전히 동일하게 인정하여 반드시 "⭕ 정답"으로 판정하십시오.
3. 수치나 부호가 다르거나 수학적으로 동치가 아니면 "❌ 오답"으로 판정하십시오.

응답 형식 (반드시 첫 줄에 판정만 출력):
[채점 결과]
⭕ 정답 (또는 ❌ 오답)

[판정 근거]
- 공식 정답: ${correctAnswer}
- 학생 답안: ${studentAnswer}
- 해설: (동치 여부에 대한 간결한 1줄 설명)`;

  return await callAIAPI(aiConfig, prompt, null, 'image/jpeg', { correctAns: correctAnswer, studentAns: studentAnswer, skipJevEquivalence: true });
};

export const autoGradeProblemSubmission = async (aiConfig, problemDesc, studentSolutionImage, customDetails = '', correctAns = null) => {
  let prompt = '';

  if (correctAns) {
    prompt = `당신은 정확하고 빠른 고등수학 채점관입니다.
선생님이 사전에 지정한 이 문제의 공식 정답은 다음과 같습니다:
[공식 정답]: ${correctAns} (객관식 번호, 단답형 숫자, 또는 LaTeX 수식)

첨부된 학생의 손글씨 풀이 사진을 보고 다음만 판정하세요:
1. 학생이 도출하여 적은 최종 답안을 찾으세요.
2. 학생의 최종 답안이 공식 정답 [${correctAns}]와 수학적으로 일치하면 [채점 결과]를 "⭕ 정답", 다르면 "❌ 오답", 글씨를 전혀 알아볼 수 없거나 다른 문제 풀이면 "🔺 채점 불가 (이미지 확인 필요)"로 판정하세요.
- 공식 정답이 서술형 수식(LaTeX)인 경우, 학생의 풀이 마지막에 적힌 수식이 수식적으로 동치인지 판정하세요. 한글 수식 표기(예: '파이'/'원주율'=π, '루트'=√, '세타'=θ, '3분의 10파이'=10π/3 등)도 수학 기호와 완전히 동일한 정답으로 인정하세요.
3. 문제를 처음부터 직접 새로 풀 필요가 전혀 없으며, 학생의 손글씨 답안과 공식 정답 [${correctAns}]의 일치 여부만 신속하고 간결하게 판정하세요.

응답 형식 (반드시 준수):
[채점 결과]
⭕ 정답 (또는 ❌ 오답, 또는 🔺 채점 불가)

[풀이 첨삭 및 피드백]
- 학생 도출 답안: (학생이 풀이 끝에 적은 답)
- 공식 정답 비교: (정답과 일치 여부 확인)
- 코멘트: (간결한 1~2줄 코멘트)`;
  } else {
    prompt = `당신은 실력 있고 친절한 전문 수학 선생님이자 채점관입니다.
학생이 제출한 수학 문제 풀이(이미지 속 손글씨 및 수식)를 비전으로 정밀 분석하여 채점하고 명확한 피드백을 제공해주세요.

[문제 정보]
${problemDesc}

채점 및 평가 기준:
1. 이미지가 흐리거나, 문제와 무관하거나, 글씨가 없어 정답/오답을 판별할 수 없는 경우 반드시 "[채점 결과]"를 "🔺 채점 불가 (이미지 확인 필요)"로 판정하세요.
2. 최종 답안이 맞았는지 확인하세요.
3. 풀이 과정의 수식 전개와 계산 논리가 맞는지 단계별로 검증하세요.
4. 실수가 있다면 어느 부분에서 부호/계산 실수가 발생했는지 정확히 짚어주세요.

응답 형식 (반드시 아래 형식에 맞추어 작성해주세요):
[채점 결과]
⭕ 정답 (또는 ❌ 오답, 또는 🔺 채점 불가 중 하나)

[풀이 첨삭 및 피드백]
- 잘한 점: (1~2줄)
- 오류/보완 포인트: (실수가 있는 경우 친절하게 설명, 맞은 경우 생략 가능)
- 핵심 개념 및 조언: (학생이 기억해야 할 핵심 팁)`;
  }

  if (customDetails.trim()) {
    prompt += `\n\n[선생님의 추가 요청사항]\n${customDetails}`;
  }

  return await callAIAPI(aiConfig, prompt, studentSolutionImage, 'image/jpeg', { correctAns });
};

export const analyzeStudentProgress = async (aiConfig, studentName, testsData, incorrectProblems, customDetails = '') => {
  let prompt = `당신은 학생의 성적을 종합 분석하는 교육 컨설턴트(학원 원장님 보조)입니다.
다음은 '${studentName}' 학생의 그동안의 시험 성적 데이터와 최근 오답 노트 기록입니다.

[시험 성적 데이터]
${JSON.stringify(testsData, null, 2)}

[최근 오답 기록]
${JSON.stringify(incorrectProblems, null, 2)}

요청사항:
1. 학생의 전반적인 학업 성취도(점수 변화 추이 등)를 평가해주세요.
2. 오답 기록과 시험 점수를 바탕으로 이 학생이 특히 취약한 부분이나 자주 하는 실수 패턴을 유추해주세요.
3. 앞으로 어떤 단원이나 유형을 집중적으로 복습해야 하는지 학부모님/원장님이 참고할 수 있도록 '향후 학습 방향'을 요약해주세요.
4. 원장님이 학생 상담 시 바로 쓸 수 있을 만큼 전문적이고 객관적인 어조로 작성해주세요 (분량: 3~4문단 내외).`;

  if (customDetails.trim()) {
    prompt += `\n\n[원장님(선생님)의 추가 요청사항/세부사항]\n${customDetails}`;
  }

  return await callAIAPI(aiConfig, prompt, null);
};

/**
 * 문제집 페이지 사진 1장에서 학생이 푼 문제 번호별 최종 답안을 JSON으로 추출 (Vision OCR)
 */
export const extractWorkbookPageAnswers = async (aiConfig, pageBase64, expectedNumbers = []) => {
  const openrouterKey = (aiConfig?.openrouterApiKey && aiConfig.openrouterApiKey.trim()) || DEFAULT_OPENROUTER_KEY || '';
  const geminiKey = (aiConfig?.geminiApiKey && aiConfig.geminiApiKey.trim()) || '';

  const numListStr = expectedNumbers.length > 0 ? expectedNumbers.join(', ') : '사진 속 모든 번호';
  const prompt = `당신은 수학 문제집에서 **학생의 손글씨 답안만** LaTeX로 옮기는 순수 OCR 변환기입니다.
[절대 금지 규칙]
- 인쇄된 수학 문제를 직접 풀거나 계산하지 마세요!
- 학생이 빈칸으로 둔 문제를 대신 풀어 채우지 마세요!
- 학생이 틀린 답을 적었더라도 절대 고치지 말고, 학생이 손으로 적은 답 그대로만 LaTeX로 옮기세요!

[이 숙제의 문항 번호 목록]
${numListStr}

[전사 규칙]
1. 사진에 보이고 학생이 직접 손으로 답을 적거나 동그라미/체크한 문항만 추출하세요 (빈칸/미풀이 문항은 제외).
2. 객관식 표시(①~⑤에 동그라미·체크)가 있으면 "①", "②", "③", "④", "⑤" 중 하나로 적으세요.
3. 주관식/서술형 최종 손글씨 답안은 순수 LaTeX 수식으로만 적으세요 (예: "\\frac{3}{4}", "2\\sqrt{3}", "4\\pi", "-12").
4. 반드시 아래 순수 JSON 형식으로만 응답하세요 (설명 문장 금지):
{
  "answers": [
    { "num": 1, "answer": "\\frac{3}{4}", "work": "" }
  ]
}`;

  let rawText = '';
  if (geminiKey) {
    try {
      rawText = await callGeminiAPI(geminiKey, prompt, pageBase64, 'image/jpeg');
    } catch (directErr) {
      console.warn('Direct Google Gemini API failed, falling back to OpenRouter/GAS Vision:', directErr);
    }
  }
  if (!rawText && openrouterKey) {
    try {
      rawText = await callOpenRouterGeminiVision(openrouterKey, prompt, pageBase64, 'image/jpeg');
    } catch (orErr) {
      console.warn('Local OpenRouter Vision failed, falling back to GAS server proxy:', orErr);
    }
  }
  if (!rawText) {
    rawText = await callGasOcrProxy(prompt, pageBase64, 'image/jpeg');
  }

  const cleaned = String(rawText || '').replace(/```json/gi, '').replace(/```/g, '').trim();
  const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    return [];
  }
  try {
    const parsed = JSON.parse(jsonMatch[0]);
    const list = Array.isArray(parsed.answers) ? parsed.answers : [];
    return list
      .map(item => ({
        num: parseInt(String(item.num || '').replace(/[^0-9]/g, ''), 10),
        answer: String(item.answer ?? '').trim(),
        work: String(item.work ?? '').trim()
      }))
      .filter(item => !Number.isNaN(item.num) && item.answer !== '');
  } catch (e) {
    console.warn('Workbook page JSON parse failed:', e, cleaned);
    return [];
  }
};

/**
 * 문제집 페이지 사진 여러 장을 Vision OCR로 읽고,
 * 각 문항을 OpenRouter Decisions API (liquid/d1.3-ultra)로 정답표와 비교 채점
 */
export const gradeWorkbookPagesWithD12Ultra = async (
  aiConfig,
  pageImages,
  problemMetaList,
  onProgress = () => {}
) => {
  const openrouterKey = (aiConfig?.openrouterApiKey && aiConfig.openrouterApiKey.trim()) || DEFAULT_OPENROUTER_KEY || '';

  const expectedNums = problemMetaList.map(p => p.problemNumber);
  const metaByNum = new Map(problemMetaList.map(p => [parseInt(p.problemNumber, 10), p]));

  // 1단계: 각 페이지 사진에서 문제 번호별 학생 답안 추출
  const extractedMap = new Map(); // num -> { num, answer, work, pageIndex, pageImage }
  for (let i = 0; i < pageImages.length; i++) {
    onProgress({
      stage: 'ocr',
      current: i + 1,
      total: pageImages.length,
      message: `${i + 1}/${pageImages.length}쪽 문제집 사진에서 풀이·답안 읽는 중...`
    });
    const found = await extractWorkbookPageAnswers(aiConfig, pageImages[i], expectedNums);
    found.forEach(item => {
      if (metaByNum.has(item.num) && !extractedMap.has(item.num)) {
        extractedMap.set(item.num, { ...item, pageIndex: i, pageImage: pageImages[i] });
      }
    });
  }

  const extractedList = Array.from(extractedMap.values()).sort((a, b) => a.num - b.num);
  if (extractedList.length === 0) {
    return { results: [], extractedCount: 0 };
  }

  // 2단계: liquid/d1.3-ultra로 정답표 대비 채점
  const results = [];
  for (let i = 0; i < extractedList.length; i++) {
    const item = extractedList[i];
    const meta = metaByNum.get(item.num);
    onProgress({
      stage: 'grade',
      current: i + 1,
      total: extractedList.length,
      message: `liquid/d1.3-ultra 채점 중 (${i + 1}/${extractedList.length}문항 · ${item.num}번)...`
    });

    const correctAns = meta?.correctAnswer !== undefined && meta?.correctAnswer !== null
      ? String(meta.correctAnswer).trim()
      : '';

    if (!correctAns) {
      results.push({
        groupId: meta.groupId,
        problemNumber: item.num,
        studentAnswer: item.answer,
        correctAnswer: '',
        work: item.work,
        pageIndex: item.pageIndex,
        pageImage: item.pageImage,
        status: 'indeterminate',
        model: 'liquid/d1.3-ultra',
        aiFeedback: `📸 [문제집 사진 제출] 인식된 답안: [${item.answer}]${item.work ? `\n풀이 요약: ${item.work}` : ''}\n⚠️ 정답표가 등록되지 않아 자동 채점 보류 (선생님 확인 필요)`
      });
      continue;
    }

    try {
      let dec;
      if (openrouterKey) {
        dec = await callTypeSafeJevDecisions(openrouterKey, correctAns, item.answer, 'liquid/d1.3-ultra');
      } else {
        const pRes = await fetch(GAS_GRADE_PROXY_URL, {
          method: 'POST',
          redirect: 'follow',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ action: 'gradeWithAI', model: 'liquid/d1.3-ultra', correctAnswer: correctAns, studentAnswer: item.answer })
        });
        dec = await pRes.json();
        if (!dec || !dec.success) throw new Error(dec?.error || 'GAS grade proxy failed');
      }
      const isCorrect = Boolean(dec.isEquivalent);
      results.push({
        groupId: meta.groupId,
        problemNumber: item.num,
        studentAnswer: item.answer,
        correctAnswer: correctAns,
        work: item.work,
        pageIndex: item.pageIndex,
        pageImage: item.pageImage,
        status: isCorrect ? 'correct' : 'incorrect',
        score: dec.score,
        confidence: dec.confidence,
        model: dec.model || 'liquid/d1.3-ultra',
        aiFeedback: `${isCorrect ? '⭕ [정답 - liquid/d1.3-ultra]' : '❌ [오답 - liquid/d1.3-ultra]'}\n• 사진 인식 답안: ${item.answer}\n• 공식 정답: ${correctAns}${item.work ? `\n• 풀이 메모: ${item.work}` : ''}`
      });
    } catch (err) {
      console.warn(`d1.3-ultra grading failed for #${item.num}, falling back to local normalization:`, err);
      const normStud = normalizeKoreanMath(normalizeChoiceNumber(item.answer));
      const normCorr = normalizeKoreanMath(normalizeChoiceNumber(correctAns));
      const isMatch = normStud !== '' && normStud === normCorr;
      results.push({
        groupId: meta.groupId,
        problemNumber: item.num,
        studentAnswer: item.answer,
        correctAnswer: correctAns,
        work: item.work,
        pageIndex: item.pageIndex,
        pageImage: item.pageImage,
        status: isMatch ? 'correct' : 'incorrect',
        model: 'liquid/d1.3-ultra (폴백)',
        aiFeedback: `${isMatch ? '⭕ [정답]' : '❌ [오답]'}\n• 사진 인식 답안: ${item.answer}\n• 공식 정답: ${correctAns}${item.work ? `\n• 풀이 메모: ${item.work}` : ''}`
      });
    }
  }

  return { results, extractedCount: extractedList.length };
};
