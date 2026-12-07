import React, { useState, useEffect, useRef, useCallback } from 'react';
import './MathInkComponent.css';

const PEN_DEFAULT = 4;
const MAX_STROKES = 500;
const DEFAULT_CANVAS_HEIGHT = 420;

export default function MathInkComponent({ onInsert, onCancel, geminiApiKey, aiConfig }) {
  const wrapRef = useRef(null);
  const bgCanvasRef = useRef(null);
  const canvasRef = useRef(null);
  const bgFileInputRef = useRef(null);
  const touchPasteBoxRef = useRef(null);

  const [isExpanded, setIsExpanded] = useState(false);
  const [canvasHeightPx, setCanvasHeightPx] = useState(DEFAULT_CANVAS_HEIGHT);
  const [isRecognizing, setIsRecognizing] = useState(false);
  const [msg, setMsg] = useState({ text: '', isErr: false });
  const [eraser, setEraser] = useState(false);
  const [penSize, setPenSize] = useState(PEN_DEFAULT);
  const [eraserSize, setEraserSize] = useState(20);
  const [penColor, setPenColor] = useState('#000000');
  const [hasBaseImage, setHasBaseImage] = useState(false);

  // 사진 편집(위치 이동 / 모서리 크기조절 / 상하좌우 여백 자르기) 상태
  const [moveBgMode, setMoveBgMode] = useState(false);
  const [isCropped, setIsCropped] = useState(false);
  const [bgScalePct, setBgScalePct] = useState(65);
  const [bgPreset, setBgPreset] = useState('top'); // 'top' | 'left' | 'full' | 'custom'
  const [penOnlyMode, setPenOnlyMode] = useState(false); // 애플펜슬/S펜 감지 시 자동 ON
  const [showTouchPasteBox, setShowTouchPasteBox] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);

  // 모두 가로폭 CW = 1.0 기준 1:1 정방형 좌표계 사용 -> 화면 비율 왜곡 0%, 아래 여백 확장 시 기존 그림·필기 고정!
  const strokesRef = useRef([]);
  const baseImageRef = useRef(null);
  const bgCropRef = useRef({ left: 0, top: 0, right: 1, bottom: 1 }); // 원본 이미지 내 자르기 영역 [0..1]
  const bgLayoutRef = useRef({ x: 0.05, y: 0.02, wNorm: 0.9 }); // CW 대비 정규화 위치·폭
  const bgDragRef = useRef(null);
  const isDrawingRef = useRef(false);
  const currentStrokeRef = useRef(null);

  const showMsg = (text, isErr = false) => setMsg({ text, isErr });

  // 현재 자르기(crop)가 반영된 유효 이미지 원본 픽셀 영역 및 종횡비 계산
  const getCroppedSourceRect = useCallback((img, crop = bgCropRef.current) => {
    if (!img || !img.naturalWidth || !img.naturalHeight) {
      return { sx: 0, sy: 0, sw: 1, sh: 1, aspect: 1 };
    }
    const sx = crop.left * img.naturalWidth;
    const sy = crop.top * img.naturalHeight;
    const sw = Math.max(8, (crop.right - crop.left) * img.naturalWidth);
    const sh = Math.max(8, (crop.bottom - crop.top) * img.naturalHeight);
    return { sx, sy, sw, sh, aspect: sh / sw };
  }, []);

  const getMaxContainWNorm = useCallback((CW, CH, img, crop = bgCropRef.current) => {
    if (!img || !img.naturalWidth || !img.naturalHeight) return 1;
    const safeW = CW || 1;
    const safeH = CH || 1;
    const aspectH = safeH / safeW;
    const { aspect } = getCroppedSourceRect(img, crop);
    return Math.min(1.0, aspectH / aspect);
  }, [getCroppedSourceRect]);

  // 배경 사진 배치 프리셋 ('top': 상단+아래 여백, 'left': 좌측+우측 여백, 'full': 꽉차게)
  const applyBgPreset = useCallback((presetName, targetImg = null, customCrop = null) => {
    const img = targetImg || baseImageRef.current;
    const crop = customCrop || bgCropRef.current;
    const canvas = canvasRef.current;
    if (!img || !img.naturalWidth || !img.naturalHeight) return;

    const CW = canvas?.width || 800;
    const CH = canvas?.height || 600;
    const aspectH = CH / CW;
    const { aspect: imgAspect } = getCroppedSourceRect(img, crop);
    const maxWNorm = getMaxContainWNorm(CW, CH, img, crop);

    let wNorm;
    let x;
    let y;

    if (presetName === 'left') {
      wNorm = Math.min(0.48, (aspectH * 0.90) / imgAspect);
      const hNorm = wNorm * imgAspect;
      x = 0.02;
      y = Math.max(0.02, (aspectH - hNorm) / 2);
    } else if (presetName === 'full') {
      wNorm = maxWNorm * 0.95;
      const hNorm = wNorm * imgAspect;
      x = (1.0 - wNorm) / 2;
      y = Math.max(0.01, (aspectH - hNorm) / 2);
    } else {
      // 기본 'top': 사진을 상단에 깔끔히 두고 아래쪽에 풀이 여백 확보
      wNorm = Math.min(0.90, (aspectH * 0.52) / imgAspect);
      x = (1.0 - wNorm) / 2;
      y = Math.min(0.025, aspectH * 0.02);
    }

    bgLayoutRef.current = { x, y, wNorm };
    const pct = Math.max(20, Math.min(150, Math.round((wNorm / (maxWNorm || 1)) * 100)));
    setBgScalePct(pct);
    setBgPreset(presetName);
  }, [getCroppedSourceRect, getMaxContainWNorm]);

  // 배경 캔버스 렌더링 (showGuide=true 이면 위치이동·모서리크기·상하좌우 여백자르기 핸들 표시, 제출 내보내기 시에는 false)
  const drawBgToContext = useCallback((ctx, CW, CH, showGuide = false) => {
    const baseImg = baseImageRef.current;
    if (!baseImg || !baseImg.naturalWidth || !baseImg.naturalHeight) return;

    const crop = bgCropRef.current;
    const { sx, sy, sw, sh, aspect } = getCroppedSourceRect(baseImg, crop);
    const layout = bgLayoutRef.current;
    const drawW = layout.wNorm * CW;
    const drawH = drawW * aspect;
    const drawX = layout.x * CW;
    const drawY = layout.y * CW;

    ctx.drawImage(baseImg, sx, sy, sw, sh, drawX, drawY, drawW, drawH);

    if (showGuide) {
      ctx.save();
      // 바깥 테두리 점선
      ctx.strokeStyle = '#2563EB';
      ctx.lineWidth = Math.max(2, CW * 0.003);
      ctx.setLineDash([8, 6]);
      ctx.strokeRect(drawX, drawY, drawW, drawH);
      ctx.setLineDash([]);

      // 1) 상·하·좌·우 4변 주황색 여백 자르기(Crop) 바 핸들
      const barLen = Math.max(22, Math.min(52, Math.min(drawW, drawH) * 0.28));
      const barThick = Math.max(6, CW * 0.009);
      const drawEdgeBar = (bx, by, bw, bh) => {
        ctx.fillStyle = '#F97316';
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 2;
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(bx, by, bw, bh, barThick / 2);
        else ctx.rect(bx, by, bw, bh);
        ctx.fill();
        ctx.stroke();
      };
      // 상(N), 하(S), 좌(W), 우(E)
      drawEdgeBar(drawX + drawW / 2 - barLen / 2, drawY - barThick / 2, barLen, barThick);
      drawEdgeBar(drawX + drawW / 2 - barLen / 2, drawY + drawH - barThick / 2, barLen, barThick);
      drawEdgeBar(drawX - barThick / 2, drawY + drawH / 2 - barLen / 2, barThick, barLen);
      drawEdgeBar(drawX + drawW - barThick / 2, drawY + drawH / 2 - barLen / 2, barThick, barLen);

      // 2) 네 모서리 파란색 크기 조절(Resize) 원형 핸들
      const r = Math.max(8, CW * 0.012);
      const corners = [
        [drawX, drawY],
        [drawX + drawW, drawY],
        [drawX, drawY + drawH],
        [drawX + drawW, drawY + drawH],
      ];
      for (const [cx, cy] of corners) {
        ctx.fillStyle = '#2563EB';
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }
  }, [getCroppedSourceRect]);

  // 필기 레이어(투명 캔버스)에만 펜/지우개 렌더링 -> 지우개가 배경 사진은 절대 건드리지 않음
  const drawStroke = useCallback((ctx, s, CW) => {
    if (!s || !s.points || s.points.length === 0) return;
    ctx.save();
    ctx.globalCompositeOperation = s.isEraser ? 'destination-out' : 'source-over';
    ctx.strokeStyle = s.isEraser ? 'rgba(0,0,0,1)' : s.color;
    ctx.lineWidth = Math.max(1, s.nsize * CW);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    s.points.forEach((p, i) => {
      const px = p.nx * CW;
      const py = p.ny * CW;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    if (s.points.length === 1) {
      const px = s.points[0].nx * CW;
      const py = s.points[0].ny * CW;
      ctx.lineTo(px + 0.01, py);
    }
    ctx.stroke();
    ctx.restore();
  }, []);

  const redrawBg = useCallback(() => {
    const bgCanvas = bgCanvasRef.current;
    if (!bgCanvas) return;
    const ctx = bgCanvas.getContext('2d');
    const CW = bgCanvas.width;
    const CH = bgCanvas.height;
    ctx.clearRect(0, 0, CW, CH);
    drawBgToContext(ctx, CW, CH, moveBgMode);
  }, [drawBgToContext, moveBgMode]);

  const redrawInk = useCallback(() => {
    const inkCanvas = canvasRef.current;
    if (!inkCanvas) return;
    const ctx = inkCanvas.getContext('2d');
    const CW = inkCanvas.width;
    const CH = inkCanvas.height;
    ctx.clearRect(0, 0, CW, CH);
    for (const s of strokesRef.current) {
      drawStroke(ctx, s, CW);
    }
  }, [drawStroke]);

  const redraw = useCallback(() => {
    redrawBg();
    redrawInk();
  }, [redrawBg, redrawInk]);

  useEffect(() => {
    redrawBg();
  }, [moveBgMode, redrawBg]);

  const syncCanvasSize = useCallback(() => {
    const inkCanvas = canvasRef.current;
    const bgCanvas = bgCanvasRef.current;
    if (!inkCanvas || !bgCanvas) return;
    const rect = inkCanvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const nextW = Math.max(300, Math.round(rect.width * dpr));
    const nextH = Math.max(200, Math.round(rect.height * dpr));
    if (
      inkCanvas.width !== nextW ||
      inkCanvas.height !== nextH ||
      bgCanvas.width !== nextW ||
      bgCanvas.height !== nextH
    ) {
      bgCanvas.width = nextW;
      bgCanvas.height = nextH;
      inkCanvas.width = nextW;
      inkCanvas.height = nextH;
    }
    redraw();
  }, [redraw]);

  useEffect(() => {
    const raf = requestAnimationFrame(() => syncCanvasSize());
    let ro = null;
    if (typeof ResizeObserver !== 'undefined' && wrapRef.current) {
      ro = new ResizeObserver(() => syncCanvasSize());
      ro.observe(wrapRef.current);
    }
    return () => {
      cancelAnimationFrame(raf);
      if (ro) ro.disconnect();
    };
  }, [syncCanvasSize, isExpanded, canvasHeightPx]);

  const handleUndo = () => {
    if (strokesRef.current.length === 0) return;
    strokesRef.current.pop();
    redrawInk();
  };

  const clearCanvas = () => {
    strokesRef.current = [];
    baseImageRef.current = null;
    bgCropRef.current = { left: 0, top: 0, right: 1, bottom: 1 };
    setHasBaseImage(false);
    setMoveBgMode(false);
    redraw();
    setMsg({ text: '', isErr: false });
  };

  const clearBackgroundOnly = () => {
    baseImageRef.current = null;
    bgCropRef.current = { left: 0, top: 0, right: 1, bottom: 1 };
    setHasBaseImage(false);
    setMoveBgMode(false);
    redraw();
    showMsg('배경 이미지만 제거되었습니다. (작성한 필기는 그대로 유지됩니다)');
  };

  // 🪄 사진 바깥의 불필요한 흰색/단색 여백 자동 감지·제거
  const handleAutoTrimMargins = () => {
    const img = baseImageRef.current;
    if (!img || !img.naturalWidth || !img.naturalHeight) return;

    try {
      const sampleW = Math.min(360, img.naturalWidth);
      const sampleH = Math.max(1, Math.round((img.naturalHeight / img.naturalWidth) * sampleW));
      const tmp = document.createElement('canvas');
      tmp.width = sampleW;
      tmp.height = sampleH;
      const tctx = tmp.getContext('2d');
      tctx.fillStyle = '#FFFFFF';
      tctx.fillRect(0, 0, sampleW, sampleH);
      tctx.drawImage(img, 0, 0, sampleW, sampleH);
      const { data } = tctx.getImageData(0, 0, sampleW, sampleH);

      const isRowBlank = (y) => {
        let minL = 255;
        let maxL = 0;
        let nonWhite = 0;
        for (let x = 2; x < sampleW - 2; x++) {
          const idx = (y * sampleW + x) * 4;
          const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
          if (lum < minL) minL = lum;
          if (lum > maxL) maxL = lum;
          if (lum < 238) nonWhite++;
        }
        return nonWhite <= Math.max(2, sampleW * 0.01) || (maxL - minL < 16);
      };

      const isColBlank = (x, topY, botY) => {
        let minL = 255;
        let maxL = 0;
        let nonWhite = 0;
        const span = Math.max(1, botY - topY + 1);
        for (let y = topY; y <= botY; y++) {
          const idx = (y * sampleW + x) * 4;
          const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
          if (lum < minL) minL = lum;
          if (lum > maxL) maxL = lum;
          if (lum < 238) nonWhite++;
        }
        return nonWhite <= Math.max(2, span * 0.01) || (maxL - minL < 16);
      };

      let top = 0;
      while (top < sampleH - 20 && isRowBlank(top)) top++;
      let bottom = sampleH - 1;
      while (bottom > top + 20 && isRowBlank(bottom)) bottom--;
      let left = 0;
      while (left < sampleW - 20 && isColBlank(left, top, bottom)) left++;
      let right = sampleW - 1;
      while (right > left + 20 && isColBlank(right, top, bottom)) right--;

      const padX = Math.round(sampleW * 0.02);
      const padY = Math.round(sampleH * 0.02);
      const nextCrop = {
        left: Math.max(0, (left - padX) / sampleW),
        top: Math.max(0, (top - padY) / sampleH),
        right: Math.min(1, (right + 1 + padX) / sampleW),
        bottom: Math.min(1, (bottom + 1 + padY) / sampleH),
      };

      if (nextCrop.right - nextCrop.left < 0.1 || nextCrop.bottom - nextCrop.top < 0.1) {
        showMsg('자동으로 잘라낼 바깥 여백이 없습니다. 주황색 테두리 막대를 직접 드래그해 잘라보세요!');
        return;
      }

      bgCropRef.current = nextCrop;
      setIsCropped(true);
      applyBgPreset(bgPreset === 'custom' ? 'top' : bgPreset, img, nextCrop);
      redrawBg();
      showMsg('🪄 사진 바깥의 불필요한 여백을 자동으로 깔끔하게 잘라냈습니다!');
    } catch {
      showMsg('주황색 상·하·좌·우 막대를 드래그하면 원하는 만큼 여백을 자를 수 있습니다.');
    }
  };

  const handleResetCrop = () => {
    const resetCrop = { left: 0, top: 0, right: 1, bottom: 1 };
    bgCropRef.current = resetCrop;
    setIsCropped(false);
    applyBgPreset(bgPreset === 'custom' ? 'top' : bgPreset, null, resetCrop);
    redrawBg();
    showMsg('사진 자르기(여백)를 원본 상태로 되돌렸습니다.');
  };

  const loadDataUrlAsBaseImage = useCallback((dataUrl) => {
    if (!dataUrl) return;
    const img = new Image();
    img.onload = () => {
      const initialCrop = { left: 0, top: 0, right: 1, bottom: 1 };
      baseImageRef.current = img;
      bgCropRef.current = initialCrop;
      setIsCropped(false);
      setHasBaseImage(true);
      setShowTouchPasteBox(false);
      // 사진 삽입 직후 바로 위치·크기·여백을 조절할 수 있도록 편집 모드로 시작! (펜을 누르면 즉시 필기 전환)
      setMoveBgMode(true);
      applyBgPreset('top', img, initialCrop);
      redraw();
      showMsg('📐 사진을 드래그해 위치 이동, 파란 모서리로 크기 조절, 주황 막대로 여백 자르기 후 [✅ 확정(필기 시작)] 또는 [✏️ 펜]을 누르세요!');
    };
    img.onerror = () => showMsg('이미지를 불러오지 못했습니다.', true);
    img.src = dataUrl;
  }, [applyBgPreset, redraw]);

  const loadBlobAsBaseImage = useCallback((blob) => {
    if (!blob) return;
    const reader = new FileReader();
    reader.onload = (ev) => loadDataUrlAsBaseImage(ev.target.result);
    reader.readAsDataURL(blob);
  }, [loadDataUrlAsBaseImage]);

  const tryLoadUrlOrHtmlImage = useCallback(async (rawSrc) => {
    if (!rawSrc) return false;
    if (rawSrc.startsWith('data:image/')) {
      loadDataUrlAsBaseImage(rawSrc);
      return true;
    }
    try {
      const res = await fetch(rawSrc);
      const blob = await res.blob();
      if (blob && blob.type.startsWith('image/')) {
        loadBlobAsBaseImage(blob);
        return true;
      }
    } catch {
      // 외부 CORS 차단 시 무시
    }
    return false;
  }, [loadBlobAsBaseImage, loadDataUrlAsBaseImage]);

  const extractImageFromClipboardData = useCallback(async (clipboardData) => {
    if (!clipboardData) return false;

    if (clipboardData.files && clipboardData.files.length > 0) {
      const imgFile = Array.from(clipboardData.files).find((f) => f.type && f.type.startsWith('image/'));
      if (imgFile) {
        loadBlobAsBaseImage(imgFile);
        return true;
      }
    }

    const items = clipboardData.items;
    if (items) {
      for (let i = 0; i < items.length; i++) {
        if (items[i].type && items[i].type.startsWith('image/')) {
          const blob = items[i].getAsFile();
          if (blob) {
            loadBlobAsBaseImage(blob);
            return true;
          }
        }
      }
    }

    const html = clipboardData.getData && clipboardData.getData('text/html');
    if (html) {
      const match = html.match(/<img[^>]+src=["']([^"']+)["']/i);
      if (match && match[1]) {
        const ok = await tryLoadUrlOrHtmlImage(match[1]);
        if (ok) return true;
      }
    }
    return false;
  }, [loadBlobAsBaseImage, tryLoadUrlOrHtmlImage]);

  useEffect(() => {
    const handleWindowPaste = async (e) => {
      const handled = await extractImageFromClipboardData(e.clipboardData);
      if (handled) {
        e.preventDefault();
      }
    };
    window.addEventListener('paste', handleWindowPaste);
    return () => window.removeEventListener('paste', handleWindowPaste);
  }, [extractImageFromClipboardData]);

  const handlePasteButtonClick = async () => {
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') {
        setShowTouchPasteBox(true);
        setTimeout(() => touchPasteBoxRef.current?.focus(), 50);
        showMsg('📲 아래 노란 칸을 한 번 터치(또는 길게 터치)한 뒤 [붙여넣기]를 눌러주세요!');
        return;
      }

      const clipItems = await navigator.clipboard.read();
      for (const item of clipItems) {
        const imgType = item.types.find((t) => t.startsWith('image/'));
        if (imgType) {
          const blob = await item.getType(imgType);
          loadBlobAsBaseImage(blob);
          return;
        }
        if (item.types.includes('text/html')) {
          const htmlBlob = await item.getType('text/html');
          const htmlText = await htmlBlob.text();
          const match = htmlText.match(/<img[^>]+src=["']([^"']+)["']/i);
          if (match && match[1]) {
            const ok = await tryLoadUrlOrHtmlImage(match[1]);
            if (ok) return;
          }
        }
      }
      showMsg('클립보드에 복사된 캡처 이미지가 없습니다. 캡처 후 [복사 및 삭제]를 먼저 눌러주세요.', true);
    } catch {
      setShowTouchPasteBox(true);
      setTimeout(() => touchPasteBoxRef.current?.focus(), 50);
      showMsg('📲 아래 노란 붙여넣기 칸을 터치(또는 길게 터치)하여 [붙여넣기]를 눌러주세요!');
    }
  };

  const handleTouchPasteBoxInput = async (e) => {
    const el = e.currentTarget;
    const imgEl = el.querySelector('img');
    if (imgEl && imgEl.src) {
      const src = imgEl.src;
      el.innerHTML = '';
      await tryLoadUrlOrHtmlImage(src);
      return;
    }
    el.innerHTML = '';
  };

  const handleBgFileChange = (e) => {
    const file = e.target.files?.[0];
    if (file) {
      loadBlobAsBaseImage(file);
    }
    e.target.value = '';
  };

  const handleCanvasDrop = async (e) => {
    e.preventDefault();
    setIsDragOver(false);

    const dt = e.dataTransfer;
    if (!dt) return;

    const file = Array.from(dt.files || []).find((f) => f.type && f.type.startsWith('image/'));
    if (file) {
      loadBlobAsBaseImage(file);
      return;
    }

    if (dt.items) {
      for (let i = 0; i < dt.items.length; i++) {
        const item = dt.items[i];
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) {
            loadBlobAsBaseImage(f);
            return;
          }
        }
      }
    }

    const html = dt.getData('text/html');
    if (html) {
      const match = html.match(/<img[^>]+src=["']([^"']+)["']/i);
      if (match && match[1]) {
        const ok = await tryLoadUrlOrHtmlImage(match[1]);
        if (ok) return;
      }
    }

    const uri = dt.getData('text/uri-list');
    if (uri) {
      const ok = await tryLoadUrlOrHtmlImage(uri.trim());
      if (ok) return;
    }

    showMsg('드롭한 항목에서 이미지를 읽을 수 없습니다. 캡처 후 [📋 캡처 붙여넣기]를 이용해주세요.', true);
  };

  const handleBgScaleChange = (nextPct) => {
    const img = baseImageRef.current;
    const canvas = canvasRef.current;
    if (!img || !canvas) return;

    const pct = Number(nextPct);
    setBgScalePct(pct);
    setBgPreset('custom');

    const maxWNorm = getMaxContainWNorm(canvas.width, canvas.height, img);
    const { aspect: imgAspect } = getCroppedSourceRect(img);
    const prev = bgLayoutRef.current;
    const prevHNorm = prev.wNorm * imgAspect;
    const cx = prev.x + prev.wNorm / 2;
    const cy = prev.y + prevHNorm / 2;

    const nextWNorm = maxWNorm * (pct / 100);
    const nextHNorm = nextWNorm * imgAspect;
    bgLayoutRef.current = {
      x: cx - nextWNorm / 2,
      y: cy - nextHNorm / 2,
      wNorm: nextWNorm,
    };
    redrawBg();
  };

  const getNormalizedPoint = (e) => {
    const canvas = canvasRef.current;
    const r = canvas.getBoundingClientRect();
    const px = (e.clientX - r.left) * (canvas.width / (r.width || 1));
    const py = (e.clientY - r.top) * (canvas.height / (r.height || 1));
    const safeW = canvas.width || 1;
    return {
      nx: px / safeW,
      ny: py / safeW,
    };
  };

  // 사진 편집 모드에서 터치/클릭한 위치가 모서리(크기 조절), 변(여백 자르기), 내부(위치 이동) 중 어디인지 판별
  const detectPhotoHandle = (nx, ny, rectW) => {
    const img = baseImageRef.current;
    if (!img) return 'move';
    const { aspect } = getCroppedSourceRect(img);
    const { x, y, wNorm } = bgLayoutRef.current;
    const hNorm = wNorm * aspect;

    // 터치 환경에서도 잘 잡히도록 24px 반경 판정
    const hit = 24 / Math.max(200, rectW || 400);

    const near = (ax, ay) => Math.hypot(nx - ax, ny - ay) <= hit * 1.15;
    // 1. 4개 모서리 우선 판정 (비율 유지 크기 조절)
    if (near(x, y)) return 'corner-nw';
    if (near(x + wNorm, y)) return 'corner-ne';
    if (near(x, y + hNorm)) return 'corner-sw';
    if (near(x + wNorm, y + hNorm)) return 'corner-se';

    // 2. 상·하·좌·우 4개 변 중앙 영역 판정 (여백 자르기 Crop)
    const inMidX = nx >= x + wNorm * 0.22 && nx <= x + wNorm * 0.78;
    const inMidY = ny >= y + hNorm * 0.22 && ny <= y + hNorm * 0.78;
    if (inMidX && Math.abs(ny - y) <= hit) return 'crop-n';
    if (inMidX && Math.abs(ny - (y + hNorm)) <= hit) return 'crop-s';
    if (inMidY && Math.abs(nx - x) <= hit) return 'crop-w';
    if (inMidY && Math.abs(nx - (x + wNorm)) <= hit) return 'crop-e';

    // 3. 그 외에는 사진 위치 이동
    return 'move';
  };

  const onPointerDown = (e) => {
    if (e.pointerType === 'pen' && !penOnlyMode) {
      setPenOnlyMode(true);
    }

    if (penOnlyMode && e.pointerType === 'touch' && !moveBgMode) {
      return;
    }

    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    // 📐 사진 위치·크기·여백 편집 모드일 때
    if (moveBgMode && baseImageRef.current) {
      const r = canvas.getBoundingClientRect();
      const pt = getNormalizedPoint(e);
      const handleType = detectPhotoHandle(pt.nx, pt.ny, r.width);
      const { aspect } = getCroppedSourceRect(baseImageRef.current);

      bgDragRef.current = {
        pointerId: e.pointerId,
        handleType,
        startClientX: e.clientX,
        startClientY: e.clientY,
        rectW: r.width || 1,
        startLayout: { ...bgLayoutRef.current, hNorm: bgLayoutRef.current.wNorm * aspect },
        startCrop: { ...bgCropRef.current },
        croppedAspect: aspect,
        rawImgAspect: baseImageRef.current.naturalHeight / baseImageRef.current.naturalWidth,
      };
      return;
    }

    isDrawingRef.current = true;
    const r = canvas.getBoundingClientRect();
    const scalePx = r.width > 0 ? canvas.width / r.width : 1;
    const strokeWidthPx = (eraser ? eraserSize : penSize) * scalePx;
    const safeW = canvas.width || 1;

    currentStrokeRef.current = {
      points: [getNormalizedPoint(e)],
      nsize: strokeWidthPx / safeW,
      isEraser: eraser,
      color: penColor,
    };
    strokesRef.current.push(currentStrokeRef.current);
    if (strokesRef.current.length > MAX_STROKES) strokesRef.current.shift();
    drawStroke(canvas.getContext('2d'), currentStrokeRef.current, safeW);
  };

  const onPointerMove = (e) => {
    if (bgDragRef.current && bgDragRef.current.pointerId === e.pointerId) {
      e.preventDefault();
      const drag = bgDragRef.current;
      const dxNorm = (e.clientX - drag.startClientX) / drag.rectW;
      const dyNorm = (e.clientY - drag.startClientY) / drag.rectW;
      const { startLayout, startCrop, handleType, croppedAspect, rawImgAspect } = drag;

      if (handleType === 'move') {
        bgLayoutRef.current = {
          ...bgLayoutRef.current,
          x: startLayout.x + dxNorm,
          y: startLayout.y + dyNorm,
        };
      } else if (handleType.startsWith('corner-')) {
        // 네 모서리 드래그: 비율을 유지하면서 크기 조절
        const minW = 0.12;
        const maxW = 1.6;
        if (handleType === 'corner-se') {
          const nextW = Math.max(minW, Math.min(maxW, startLayout.wNorm + dxNorm));
          bgLayoutRef.current = { x: startLayout.x, y: startLayout.y, wNorm: nextW };
        } else if (handleType === 'corner-sw') {
          const rightX = startLayout.x + startLayout.wNorm;
          const nextW = Math.max(minW, Math.min(maxW, startLayout.wNorm - dxNorm));
          bgLayoutRef.current = { x: rightX - nextW, y: startLayout.y, wNorm: nextW };
        } else if (handleType === 'corner-ne') {
          const bottomY = startLayout.y + startLayout.hNorm;
          const nextW = Math.max(minW, Math.min(maxW, startLayout.wNorm + dxNorm));
          const nextH = nextW * croppedAspect;
          bgLayoutRef.current = { x: startLayout.x, y: bottomY - nextH, wNorm: nextW };
        } else if (handleType === 'corner-nw') {
          const rightX = startLayout.x + startLayout.wNorm;
          const bottomY = startLayout.y + startLayout.hNorm;
          const nextW = Math.max(minW, Math.min(maxW, startLayout.wNorm - dxNorm));
          const nextH = nextW * croppedAspect;
          bgLayoutRef.current = { x: rightX - nextW, y: bottomY - nextH, wNorm: nextW };
        }
        const canvas = canvasRef.current;
        if (canvas && baseImageRef.current) {
          const maxWNorm = getMaxContainWNorm(canvas.width, canvas.height, baseImageRef.current);
          setBgScalePct(Math.max(20, Math.min(160, Math.round((bgLayoutRef.current.wNorm / (maxWNorm || 1)) * 100))));
        }
      } else if (handleType.startsWith('crop-')) {
        // 상·하·좌·우 주황 막대 드래그: 사진 배율은 그대로 고정한 채 여백만 깔끔하게 잘라내기(Crop)!
        const fullW = startLayout.wNorm / Math.max(0.05, startCrop.right - startCrop.left);
        const fullH = fullW * rawImgAspect;
        const minSpan = 0.08;

        if (handleType === 'crop-n') {
          const nextTop = Math.max(0, Math.min(startCrop.bottom - minSpan, startCrop.top + dyNorm / fullH));
          const actualDy = (nextTop - startCrop.top) * fullH;
          bgCropRef.current = { ...startCrop, top: nextTop };
          bgLayoutRef.current = { ...startLayout, y: startLayout.y + actualDy };
        } else if (handleType === 'crop-s') {
          const nextBottom = Math.min(1, Math.max(startCrop.top + minSpan, startCrop.bottom + dyNorm / fullH));
          bgCropRef.current = { ...startCrop, bottom: nextBottom };
        } else if (handleType === 'crop-w') {
          const nextLeft = Math.max(0, Math.min(startCrop.right - minSpan, startCrop.left + dxNorm / fullW));
          const actualDx = (nextLeft - startCrop.left) * fullW;
          const nextWNorm = fullW * (startCrop.right - nextLeft);
          bgCropRef.current = { ...startCrop, left: nextLeft };
          bgLayoutRef.current = { x: startLayout.x + actualDx, y: startLayout.y, wNorm: nextWNorm };
        } else if (handleType === 'crop-e') {
          const nextRight = Math.min(1, Math.max(startCrop.left + minSpan, startCrop.right + dxNorm / fullW));
          const nextWNorm = fullW * (nextRight - startCrop.left);
          bgCropRef.current = { ...startCrop, right: nextRight };
          bgLayoutRef.current = { x: startLayout.x, y: startLayout.y, wNorm: nextWNorm };
        }
      }

      setBgPreset('custom');
      redrawBg();
      return;
    }

    if (!isDrawingRef.current) return;
    if (penOnlyMode && e.pointerType === 'touch') return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const p = getNormalizedPoint(e);
    const stroke = currentStrokeRef.current;
    if (!stroke) return;
    const prev = stroke.points[stroke.points.length - 1];
    stroke.points.push(p);
    drawStroke(canvas.getContext('2d'), { ...stroke, points: [prev, p] }, canvas.width || 1);
  };

  const onPointerUp = (e) => {
    if (bgDragRef.current && (!e || bgDragRef.current.pointerId === e.pointerId)) {
      if (bgDragRef.current.handleType?.startsWith('crop-')) {
        const c = bgCropRef.current;
        setIsCropped(c.left > 0.005 || c.top > 0.005 || c.right < 0.995 || c.bottom < 0.995);
      }
      bgDragRef.current = null;
    }
    isDrawingRef.current = false;
    currentStrokeRef.current = null;
  };

  const whenMathJaxReady = () => {
    return new Promise((resolve) => {
      const deadline = Date.now() + 15000;
      const check = () => {
        if (window.MathJax && typeof MathJax.tex2svg === 'function' && MathJax.startup && MathJax.startup.promise) {
          MathJax.startup.promise.then(resolve);
        } else if (Date.now() > deadline) resolve();
        else setTimeout(check, 50);
      };
      check();
    });
  };

  const stripDelimiters = (s) => s.replace(/^\\\[/, '').replace(/\\\]$/, '').replace(/^\\\(/, '').replace(/\\\)$/, '').replace(/^\$\$/, '').replace(/\$\$$/, '').replace(/^\$/, '').replace(/\$$/, '').trim();

  const latexToPng = async (latex) => {
    await whenMathJaxReady();
    return new Promise((resolve) => {
      let svg = null;
      try {
        if (latex && window.MathJax && typeof window.MathJax.tex2svg === 'function') {
          const node = window.MathJax.tex2svg(stripDelimiters(latex), { display: true });
          svg = node.querySelector('svg');
        }
      } catch (err) {
        console.error('MathJax tex2svg error:', err);
      }

      if (!svg) return resolve(null);

      try {
        const scale = 3;
        let vbWidth = 0;
        let vbHeight = 0;

        const viewBox = svg.getAttribute('viewBox');
        if (viewBox) {
          const parts = viewBox.trim().split(/\s+/).map(Number);
          if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
            vbWidth = parts[2];
            vbHeight = parts[3];
          }
        }

        let mathW = vbWidth > 0 ? Math.round((vbWidth / 1000) * 16 * scale) : 320;
        let mathH = vbHeight > 0 ? Math.round((vbHeight / 1000) * 16 * scale) : 120;

        if (mathW <= 0 || mathH <= 0) {
          const wAttr = parseFloat(svg.getAttribute('width')) || 16;
          const hAttr = parseFloat(svg.getAttribute('height')) || 6;
          mathW = Math.round(wAttr * 16 * scale);
          mathH = Math.round(hAttr * 16 * scale);
        }

        mathW = Math.max(120, mathW);
        mathH = Math.max(60, mathH);

        const clonedSvg = svg.cloneNode(true);
        clonedSvg.setAttribute('width', `${mathW}px`);
        clonedSvg.setAttribute('height', `${mathH}px`);
        clonedSvg.removeAttribute('style');

        const svgString = new XMLSerializer().serializeToString(clonedSvg);
        const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const img = new Image();

        img.onload = () => {
          const c = document.createElement('canvas');
          const cctx = c.getContext('2d');
          const pad = 20 * scale;
          c.width = mathW + pad * 2;
          c.height = mathH + pad * 2;
          cctx.fillStyle = '#ffffff';
          cctx.fillRect(0, 0, c.width, c.height);
          cctx.drawImage(img, pad, pad, mathW, mathH);
          URL.revokeObjectURL(url);
          resolve(c.toDataURL('image/png'));
        };

        img.onerror = () => {
          URL.revokeObjectURL(url);
          resolve(null);
        };

        img.src = url;
      } catch (calcErr) {
        console.error('latexToPng calculation error:', calcErr);
        resolve(null);
      }
    });
  };

  const checkCanvasHasInk = (inkCanvas) => {
    try {
      const ctx = inkCanvas.getContext('2d');
      const { data } = ctx.getImageData(0, 0, inkCanvas.width, inkCanvas.height);
      for (let i = 3; i < data.length; i += 16) {
        if (data[i] > 16) return true;
      }
      return false;
    } catch {
      return strokesRef.current.some((s) => !s.isEraser);
    }
  };

  // 깨끗한 배경+필기 합본 생성 (편집 핸들 제외)
  const buildCompositeCanvas = (inkCanvas, hasBg, hasInk) => {
    const compositeCanvas = document.createElement('canvas');
    compositeCanvas.width = inkCanvas.width;
    compositeCanvas.height = inkCanvas.height;
    const compCtx = compositeCanvas.getContext('2d');
    compCtx.fillStyle = '#FFFFFF';
    compCtx.fillRect(0, 0, compositeCanvas.width, compositeCanvas.height);
    if (hasBg) {
      drawBgToContext(compCtx, compositeCanvas.width, compositeCanvas.height, false);
    }
    if (hasInk) {
      compCtx.drawImage(inkCanvas, 0, 0);
    }
    return compositeCanvas;
  };

  // 1. ✨ 손글씨 수식 자동인식 (배경 사진이 있어도 펜 필기가 남아 있으면 배경을 제외한 순수 필기만 LaTeX 변환!)
  const handleAutoRecognize = async () => {
    const inkCanvas = canvasRef.current;
    if (!inkCanvas) return;

    const hasInk = checkCanvasHasInk(inkCanvas);
    const hasBg = Boolean(baseImageRef.current);

    if (!hasInk && !hasBg) {
      showMsg('먼저 화면에 수식이나 글씨를 작성해주세요.', true);
      return;
    }

    const ocrCanvas = document.createElement('canvas');
    ocrCanvas.width = inkCanvas.width;
    ocrCanvas.height = inkCanvas.height;
    const ocrCtx = ocrCanvas.getContext('2d');
    ocrCtx.fillStyle = '#FFFFFF';
    ocrCtx.fillRect(0, 0, ocrCanvas.width, ocrCanvas.height);
    if (hasInk) {
      ocrCtx.drawImage(inkCanvas, 0, 0);
    } else {
      drawBgToContext(ocrCtx, ocrCanvas.width, ocrCanvas.height, false);
    }
    const base64ForOcr = ocrCanvas.toDataURL('image/jpeg', 0.9);

    const compositeCanvas = buildCompositeCanvas(inkCanvas, hasBg, hasInk);

    setIsRecognizing(true);
    setMoveBgMode(false);
    showMsg(hasInk && hasBg
      ? '⚡ 배경 캡처는 제외하고 작성한 손글씨 필기만 LaTeX 수식으로 변환 중입니다...'
      : '⚡ 필기를 순수 LaTeX 수식으로 변환 중입니다...');

    try {
      const { extractStudentMathToLatex } = await import('../utils/gemini');
      const activeGeminiKey = (aiConfig && aiConfig.geminiApiKey) || geminiApiKey || '';
      const activeOrKey = (aiConfig && aiConfig.openrouterApiKey) || '';

      let result = await extractStudentMathToLatex(activeGeminiKey, base64ForOcr, activeOrKey);
      result = String(result || '').replace(/```latex/gi, '').replace(/```/g, '').replace(/^\$+|\$+$/g, '').trim();

      if (hasBg) {
        onInsert(compositeCanvas.toDataURL('image/jpeg', 0.85), result);
      } else {
        const png = await latexToPng(result);
        if (png) {
          onInsert(png, result);
        } else {
          onInsert(compositeCanvas.toDataURL('image/png'), result);
        }
      }
    } catch (err) {
      console.error('Auto recognize error:', err);
      showMsg(`자동인식 실패: ${err.message}. [필기 넣기]로 바로 제출하실 수 있습니다.`, true);
    } finally {
      setIsRecognizing(false);
    }
  };

  // 2. ✍️ 필기 넣기
  const handleDirectInsert = () => {
    const inkCanvas = canvasRef.current;
    if (!inkCanvas) return;

    const hasInk = checkCanvasHasInk(inkCanvas);
    const hasBg = Boolean(baseImageRef.current);

    if (!hasInk && !hasBg) {
      showMsg('먼저 화면에 수식이나 글씨를 작성해주세요.', true);
      return;
    }

    setMoveBgMode(false);
    const exportCanvas = buildCompositeCanvas(inkCanvas, hasBg, hasInk);
    onInsert(exportCanvas.toDataURL('image/png'), null);
  };

  const selectPenMode = (nextColor = null) => {
    if (nextColor) setPenColor(nextColor);
    setEraser(false);
    setMoveBgMode(false);
  };

  const selectEraserMode = () => {
    setEraser(true);
    setMoveBgMode(false);
  };

  const content = (
    <div className={`mathink-container ${isExpanded ? 'expanded' : 'inline'}`}>
      {/* Header */}
      <div className="mathink-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span style={{ fontSize: '15px', fontWeight: 'bold', color: '#111' }}>
            ✍️ 수식 및 풀이 필기 입력
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <button
            className="mathink-primary-btn"
            onClick={handleAutoRecognize}
            disabled={isRecognizing}
            style={{
              backgroundColor: '#1E88E5',
              color: '#fff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '5px',
              fontSize: '13px',
              padding: '7px 12px',
              borderRadius: '8px',
              border: 'none',
              cursor: isRecognizing ? 'not-allowed' : 'pointer',
              fontWeight: 'bold',
              whiteSpace: 'nowrap',
              boxShadow: '0 2px 4px rgba(30, 136, 229, 0.3)'
            }}
          >
            {isRecognizing ? '🔍 AI 인식 중...' : '✨ 자동인식'}
          </button>

          <button
            className="mathink-primary-btn"
            onClick={handleDirectInsert}
            disabled={isRecognizing}
            style={{
              backgroundColor: '#43A047',
              color: '#fff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '5px',
              fontSize: '13px',
              padding: '7px 12px',
              borderRadius: '8px',
              border: 'none',
              cursor: 'pointer',
              fontWeight: 'bold',
              whiteSpace: 'nowrap',
              boxShadow: '0 2px 4px rgba(67, 160, 71, 0.3)'
            }}
          >
            ✍️ 필기 넣기
          </button>

          <button
            type="button"
            onClick={() => setIsExpanded(!isExpanded)}
            style={{
              padding: '7px 12px',
              borderRadius: '8px',
              border: isExpanded ? '1px solid #1E88E5' : '1px solid #cbd5e1',
              backgroundColor: isExpanded ? '#E3F2FD' : '#f8f9fa',
              color: isExpanded ? '#1565C0' : '#334155',
              fontSize: '13px',
              fontWeight: 'bold',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              whiteSpace: 'nowrap'
            }}
          >
            {isExpanded ? '🗗 기본 크기로 축소' : '⛶ 필기창 전체확대'}
          </button>
          <button className="mathink-cancel" onClick={onCancel} style={{ padding: '7px 12px', fontSize: '13px', whiteSpace: 'nowrap' }}>✕ 닫기</button>
        </div>
      </div>

      {/* Main Canvas & Tools */}
      <div className="mathink-main">
        <div className="mathink-panel" style={{ padding: '12px', gap: '10px' }}>
          {/* Main Toolbar */}
          <div className="mathink-toolbar" style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
            <button type="button" onClick={handleUndo} className="mathink-tool" title="방금 그은 획 되돌리기">↩️ 되돌리기</button>
            <button type="button" onClick={clearCanvas} className="mathink-tool">모두 지우기</button>

            <input
              ref={bgFileInputRef}
              type="file"
              accept="image/*"
              onChange={handleBgFileChange}
              style={{ display: 'none' }}
            />
            <button
              type="button"
              onClick={handlePasteButtonClick}
              className="mathink-tool"
              style={{ backgroundColor: '#EFF6FF', borderColor: '#93C5FD', color: '#1D4ED8' }}
              title="아이패드 캡처 [복사 및 삭제] 후 탭하거나 PC Ctrl+V로 바로 붙여넣기"
            >
              📋 캡처 붙여넣기
            </button>
            <button
              type="button"
              onClick={() => bgFileInputRef.current?.click()}
              className="mathink-tool"
              title="아이패드 사진 보관함 / 카메라 촬영 / 파일에서 이미지 불러오기"
            >
              🖼️ 사진·보관함
            </button>

            <div style={{ borderLeft: '1px solid #ccc', height: '22px', margin: '0 2px' }}></div>

            {/* Color Selector */}
            <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
              <button
                type="button"
                onClick={() => selectPenMode('#000000')}
                style={{ width: '24px', height: '24px', borderRadius: '50%', backgroundColor: '#000000', border: penColor === '#000000' && !eraser && !moveBgMode ? '2px solid #2196F3' : '2px solid transparent', cursor: 'pointer', padding: 0 }}
                title="검은색 펜"
              />
              <button
                type="button"
                onClick={() => selectPenMode('#FF3B30')}
                style={{ width: '24px', height: '24px', borderRadius: '50%', backgroundColor: '#FF3B30', border: penColor === '#FF3B30' && !eraser && !moveBgMode ? '2px solid #2196F3' : '2px solid transparent', cursor: 'pointer', padding: 0 }}
                title="빨간색 펜"
              />
              <button
                type="button"
                onClick={() => selectPenMode('#007AFF')}
                style={{ width: '24px', height: '24px', borderRadius: '50%', backgroundColor: '#007AFF', border: penColor === '#007AFF' && !eraser && !moveBgMode ? '2px solid #2196F3' : '2px solid transparent', cursor: 'pointer', padding: 0 }}
                title="파란색 펜"
              />
            </div>

            <div style={{ borderLeft: '1px solid #ccc', height: '22px', margin: '0 2px' }}></div>

            {/* Pen & Eraser & Palm Rejection */}
            <button
              type="button"
              onClick={() => selectPenMode()}
              className={`mathink-tool ${!eraser && !moveBgMode ? 'active' : ''}`}
              style={{ display: 'flex', alignItems: 'center', gap: '5px' }}
            >
              <span>✏️ 펜</span>
              <span style={{
                display: 'inline-block',
                width: '10px',
                height: '10px',
                borderRadius: '50%',
                backgroundColor: penColor,
                border: '1px solid #999'
              }}></span>
            </button>

            <button
              type="button"
              onClick={selectEraserMode}
              className={`mathink-tool ${eraser && !moveBgMode ? 'active' : ''}`}
              title="배경 사진은 유지하고 펜 필기만 지웁니다"
            >
              🧹 지우개
            </button>

            <button
              type="button"
              onClick={() => setPenOnlyMode((v) => !v)}
              className={`mathink-tool ${penOnlyMode ? 'active' : ''}`}
              title="애플펜슬/S펜 사용 시 손바닥 터치를 무시합니다 (펜 감지 시 자동 켜짐)"
            >
              {penOnlyMode ? '🖐️ 손바닥무시 ON' : '🖐️ 손바닥무시'}
            </button>

            <div style={{ flex: 1 }}></div>

            <label className="mathink-tool-label" style={{ fontSize: '12.5px', color: '#555' }}>
              {eraser ? '지우개 크기' : '펜 굵기'}
            </label>
            <input
              type="range"
              min="1"
              max={eraser ? '50' : '18'}
              value={eraser ? eraserSize : penSize}
              onChange={(e) => (eraser ? setEraserSize(Number(e.target.value)) : setPenSize(Number(e.target.value)))}
              style={{ width: '85px' }}
            />
          </div>

          {/* iPad Chrome / 인앱 브라우저용 터치 붙여넣기 폴백 바 */}
          {showTouchPasteBox && (
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              backgroundColor: '#FEF9C3',
              border: '1.5px dashed #CA8A04',
              borderRadius: '8px',
              padding: '6px 10px',
              flexWrap: 'wrap'
            }}>
              <div
                ref={touchPasteBoxRef}
                contentEditable
                suppressContentEditableWarning
                inputMode="none"
                onPaste={async (e) => {
                  const ok = await extractImageFromClipboardData(e.clipboardData);
                  if (ok) e.preventDefault();
                  e.currentTarget.innerHTML = '';
                }}
                onInput={handleTouchPasteBoxInput}
                style={{
                  flex: 1,
                  minWidth: '210px',
                  padding: '8px 12px',
                  backgroundColor: '#FFFFFF',
                  border: '1px solid #EAB308',
                  borderRadius: '6px',
                  fontSize: '13px',
                  fontWeight: 'bold',
                  color: '#854D0E',
                  textAlign: 'center',
                  outline: 'none',
                  cursor: 'pointer'
                }}
              >
                📲 여기를 터치(또는 길게 터치) 후 [붙여넣기]를 탭하세요
              </div>
              <button
                type="button"
                onClick={() => setShowTouchPasteBox(false)}
                className="mathink-tool"
                style={{ fontSize: '12px', padding: '5px 8px' }}
              >
                닫기
              </button>
            </div>
          )}

          {/* 📐 사진 위치 이동 · 모서리 크기 조절 · 상하좌우 여백 자르기 컨트롤 바 */}
          {hasBaseImage && (
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              flexWrap: 'wrap',
              backgroundColor: moveBgMode ? '#EFF6FF' : '#F1F5F9',
              border: moveBgMode ? '1.5px solid #3B82F6' : '1px solid #CBD5E1',
              borderRadius: '8px',
              padding: '7px 10px'
            }}>
              <button
                type="button"
                onClick={() => setMoveBgMode((v) => !v)}
                className="mathink-tool"
                style={{
                  fontSize: '12.5px',
                  padding: '5px 10px',
                  backgroundColor: moveBgMode ? '#2563EB' : '#FFFFFF',
                  borderColor: '#2563EB',
                  color: moveBgMode ? '#FFFFFF' : '#1D4ED8',
                  fontWeight: 'bold'
                }}
              >
                {moveBgMode ? '✅ 위치·여백 확정 (필기 시작)' : '📐 사진 위치·여백 조절'}
              </button>

              <button
                type="button"
                onClick={handleAutoTrimMargins}
                className="mathink-tool"
                style={{ fontSize: '12px', padding: '4px 8px', backgroundColor: '#FFF7ED', borderColor: '#FB923C', color: '#C2410C' }}
                title="캡처 사진 바깥의 불필요한 흰 여백을 자동으로 잘라냅니다"
              >
                🪄 흰여백 자동제거
              </button>

              {isCropped && (
                <button
                  type="button"
                  onClick={handleResetCrop}
                  className="mathink-tool"
                  style={{ fontSize: '12px', padding: '4px 8px' }}
                  title="잘라낸 여백을 원본으로 되돌립니다"
                >
                  ↺ 자르기 복원
                </button>
              )}

              <div style={{ borderLeft: '1px solid #cbd5e1', height: '18px', margin: '0 2px' }}></div>

              <button
                type="button"
                onClick={() => { applyBgPreset('top'); redrawBg(); }}
                className={`mathink-tool ${bgPreset === 'top' ? 'active' : ''}`}
                style={{ fontSize: '12px', padding: '4px 8px' }}
              >
                ⬆️ 상단(아래 여백)
              </button>
              <button
                type="button"
                onClick={() => { applyBgPreset('left'); redrawBg(); }}
                className={`mathink-tool ${bgPreset === 'left' ? 'active' : ''}`}
                style={{ fontSize: '12px', padding: '4px 8px' }}
              >
                ⬅️ 좌측(우측 여백)
              </button>
              <button
                type="button"
                onClick={() => { applyBgPreset('full'); redrawBg(); }}
                className={`mathink-tool ${bgPreset === 'full' ? 'active' : ''}`}
                style={{ fontSize: '12px', padding: '4px 8px' }}
              >
                ⛶ 꽉차게
              </button>

              <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                <span style={{ fontSize: '12px', color: '#475569' }}>크기 {bgScalePct}%</span>
                <input
                  type="range"
                  min="20"
                  max="150"
                  value={bgScalePct}
                  onChange={(e) => handleBgScaleChange(e.target.value)}
                  style={{ width: '75px' }}
                />
              </div>

              <div style={{ flex: 1 }}></div>

              <button
                type="button"
                onClick={clearBackgroundOnly}
                className="mathink-tool"
                style={{ fontSize: '12px', padding: '4px 8px', color: '#DC2626', borderColor: '#FCA5A5' }}
                title="작성한 필기는 그대로 두고 배경 이미지만 제거합니다"
              >
                ✕ 배경만 제거
              </button>

              {moveBgMode && (
                <div style={{ width: '100%', fontSize: '11.5px', color: '#1E40AF', fontWeight: 600, marginTop: '2px' }}>
                  💡 <b>사진 안쪽 드래그</b>: 위치 이동 &nbsp;|&nbsp; <b style={{ color: '#2563EB' }}>● 파란 모서리</b>: 크기 조절 &nbsp;|&nbsp; <b style={{ color: '#EA580C' }}>▬ 주황 막대(상·하·좌·우)</b>: 사진 여백 직접 자르기
                </div>
              )}
            </div>
          )}

          {/* Drawing Canvas Area (2-Layer: 하단 배경 사진 캔버스 + 상단 투명 필기 캔버스) */}
          <div
            ref={wrapRef}
            className={`mathink-canvas-wrap ${isDragOver ? 'drag-over' : ''}`}
            onDragEnter={(e) => { e.preventDefault(); setIsDragOver(true); }}
            onDragOver={(e) => {
              e.preventDefault();
              if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
              if (!isDragOver) setIsDragOver(true);
            }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={handleCanvasDrop}
            style={{
              width: '100%',
              borderRadius: '10px',
              border: moveBgMode ? '2px dashed #2563EB' : '2px solid #cbd5e1',
            }}
          >
            <canvas
              ref={bgCanvasRef}
              className="mathink-bg-canvas"
            />
            <canvas
              ref={canvasRef}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              className="mathink-draw-canvas"
              style={{
                cursor: moveBgMode ? 'move' : 'crosshair',
                ...(!isExpanded ? { height: `${canvasHeightPx}px` } : {}),
              }}
            />
            {isDragOver && (
              <div style={{
                position: 'absolute',
                inset: 0,
                backgroundColor: 'rgba(37, 99, 235, 0.10)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                zIndex: 5,
                pointerEvents: 'none',
                fontWeight: 'bold',
                color: '#1D4ED8',
                fontSize: '15px'
              }}>
                📥 여기에 캡처 이미지를 놓으세요
              </div>
            )}
          </div>

          {/* 하단 종이 풀이 여백 확장 바 (기본 창 모드에서 아래쪽 빈 풀이 공간을 노트처럼 계속 늘릴 수 있음!) */}
          {!isExpanded && (
            <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: '6px' }}>
              <span style={{ fontSize: '12px', color: '#64748B' }}>📄 종이 세로 여백:</span>
              {canvasHeightPx > 340 && (
                <button
                  type="button"
                  onClick={() => setCanvasHeightPx((h) => Math.max(320, h - 180))}
                  className="mathink-tool"
                  style={{ fontSize: '12px', padding: '3px 8px' }}
                >
                  ➖ 여백 줄이기
                </button>
              )}
              <button
                type="button"
                onClick={() => setCanvasHeightPx((h) => Math.min(1320, h + 200))}
                className="mathink-tool"
                style={{ fontSize: '12px', padding: '3px 9px', backgroundColor: '#F8FAFC', borderColor: '#94A3B8' }}
                title="기존 사진과 필기는 그대로 둔 채 아래쪽 풀이 공간만 더 넓힙니다"
              >
                ➕ 아래 풀이여백 늘리기
              </button>
            </div>
          )}

          {msg.text && (
            <p className={`mathink-msg ${msg.isErr ? 'err' : ''}`} style={{ textAlign: 'center', margin: '2px 0', fontSize: '12.5px', fontWeight: 'bold' }}>
              {msg.text}
            </p>
          )}
        </div>
      </div>
    </div>
  );

  if (isExpanded) {
    return (
      <div className="mathink-overlay">
        {content}
      </div>
    );
  }

  return (
    <div className="mathink-inline-container">
      {content}
    </div>
  );
}
