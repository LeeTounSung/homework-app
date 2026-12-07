import React, { useState, useEffect, useRef, useCallback } from 'react';
import './MathInkComponent.css';

const PEN_DEFAULT = 4;
const MAX_STROKES = 500;

export default function MathInkComponent({ onInsert, onCancel, geminiApiKey, aiConfig }) {
  const wrapRef = useRef(null);
  const bgCanvasRef = useRef(null);
  const canvasRef = useRef(null);
  const bgFileInputRef = useRef(null);
  const touchPasteBoxRef = useRef(null);

  const [isExpanded, setIsExpanded] = useState(false);
  const [isRecognizing, setIsRecognizing] = useState(false);
  const [msg, setMsg] = useState({ text: '', isErr: false });
  const [eraser, setEraser] = useState(false);
  const [penSize, setPenSize] = useState(PEN_DEFAULT);
  const [eraserSize, setEraserSize] = useState(20);
  const [penColor, setPenColor] = useState('#000000');
  const [hasBaseImage, setHasBaseImage] = useState(false);

  // 아이패드/태블릿 전용 편의 상태
  const [moveBgMode, setMoveBgMode] = useState(false);
  const [bgScalePct, setBgScalePct] = useState(65);
  const [bgPreset, setBgPreset] = useState('top'); // 'top' | 'left' | 'full' | 'custom'
  const [penOnlyMode, setPenOnlyMode] = useState(false); // 애플펜슬/S펜 감지 시 자동 활성화 (손바닥 터치 무시)
  const [showTouchPasteBox, setShowTouchPasteBox] = useState(false); // iPad Chrome 등 clipboard.read 제한 브라우저용 터치 붙여넣기 칸
  const [isDragOver, setIsDragOver] = useState(false);

  // Drawing & Background state refs (모두 가로폭 CW = 1.0 기준 1:1 정방형 좌표계 사용 -> 모바일/아이패드 비율 왜곡 0%)
  const strokesRef = useRef([]);
  const baseImageRef = useRef(null);
  const bgLayoutRef = useRef({ x: 0.05, y: 0.02, wNorm: 0.9 }); // CW 기준 정규화 좌표
  const bgDragRef = useRef(null);
  const isDrawingRef = useRef(false);
  const currentStrokeRef = useRef(null);

  const showMsg = (text, isErr = false) => setMsg({ text, isErr });

  // 이미지의 최대 contain 폭(CW 대비 비율) 계산
  const getMaxContainWNorm = useCallback((CW, CH, img) => {
    if (!img || !img.naturalWidth || !img.naturalHeight) return 1;
    const safeW = CW || 1;
    const safeH = CH || 1;
    const aspectH = safeH / safeW;
    const imgAspect = img.naturalHeight / img.naturalWidth;
    return Math.min(1.0, aspectH / imgAspect);
  }, []);

  // 배경 사진 배치 프리셋 적용 ('top': 상단+아래 풀이여백, 'left': 좌측+우측 풀이여백, 'full': 화면 꽉차게)
  const applyBgPreset = useCallback((presetName, targetImg = null) => {
    const img = targetImg || baseImageRef.current;
    const canvas = canvasRef.current;
    if (!img || !img.naturalWidth || !img.naturalHeight) return;

    const CW = canvas?.width || 800;
    const CH = canvas?.height || 600;
    const aspectH = CH / CW;
    const imgAspect = img.naturalHeight / img.naturalWidth;
    const maxWNorm = getMaxContainWNorm(CW, CH, img);

    let wNorm;
    let x;
    let y;

    if (presetName === 'left') {
      wNorm = Math.min(0.48, (aspectH * 0.92) / imgAspect);
      const hNorm = wNorm * imgAspect;
      x = 0.02;
      y = Math.max(0.02, (aspectH - hNorm) / 2);
    } else if (presetName === 'full') {
      wNorm = maxWNorm * 0.96;
      const hNorm = wNorm * imgAspect;
      x = (1.0 - wNorm) / 2;
      y = Math.max(0.01, (aspectH - hNorm) / 2);
    } else {
      // 기본 'top': 아이패드 굿노트처럼 캡처 문제를 상단에 두고 아래쪽에 넉넉한 풀이 여백 확보!
      wNorm = Math.min(0.90, (aspectH * 0.54) / imgAspect);
      x = (1.0 - wNorm) / 2;
      y = Math.min(0.025, aspectH * 0.02);
    }

    bgLayoutRef.current = { x, y, wNorm };
    const pct = Math.max(20, Math.min(130, Math.round((wNorm / (maxWNorm || 1)) * 100)));
    setBgScalePct(pct);
    setBgPreset(presetName);
  }, [getMaxContainWNorm]);

  // 배경 캔버스 렌더링 (showGuide=true 이면 '✋ 사진 이동' 모드일 때 파란 점선 테두리 표시, 내보내기 시에는 false)
  const drawBgToContext = useCallback((ctx, CW, CH, showGuide = false) => {
    const baseImg = baseImageRef.current;
    if (!baseImg || !baseImg.naturalWidth || !baseImg.naturalHeight) return;

    const layout = bgLayoutRef.current;
    const imgAspect = baseImg.naturalHeight / baseImg.naturalWidth;
    const drawW = layout.wNorm * CW;
    const drawH = drawW * imgAspect;
    const drawX = layout.x * CW;
    const drawY = layout.y * CW;

    ctx.drawImage(baseImg, drawX, drawY, drawW, drawH);

    if (showGuide) {
      ctx.save();
      ctx.strokeStyle = '#2563EB';
      ctx.lineWidth = Math.max(2, CW * 0.003);
      ctx.setLineDash([8, 6]);
      ctx.strokeRect(drawX, drawY, drawW, drawH);
      ctx.restore();
    }
  }, []);

  // 필기 레이어(투명 캔버스)에만 펜/지우개 렌더링 -> 지우개(destination-out)가 배경 사진은 절대 지우지 않고 펜 필기만 지움!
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
  }, [syncCanvasSize, isExpanded]);

  const handleUndo = () => {
    if (strokesRef.current.length === 0) return;
    strokesRef.current.pop();
    redrawInk();
  };

  const clearCanvas = () => {
    strokesRef.current = [];
    baseImageRef.current = null;
    setHasBaseImage(false);
    setMoveBgMode(false);
    redraw();
    setMsg({ text: '', isErr: false });
  };

  const clearBackgroundOnly = () => {
    baseImageRef.current = null;
    setHasBaseImage(false);
    setMoveBgMode(false);
    redraw();
    showMsg('배경 이미지만 제거되었습니다. (작성한 필기는 그대로 유지됩니다)');
  };

  const loadDataUrlAsBaseImage = useCallback((dataUrl) => {
    if (!dataUrl) return;
    const img = new Image();
    img.onload = () => {
      baseImageRef.current = img;
      setHasBaseImage(true);
      setMoveBgMode(false);
      setShowTouchPasteBox(false);
      applyBgPreset('top', img);
      redraw();
      showMsg('📌 캡처 이미지가 삽입되었습니다! 아래 여백이나 그림 위에 바로 필기하세요. (지우개는 필기만 지웁니다)');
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
      // 외부 CORS 차단 시 안내
    }
    return false;
  }, [loadBlobAsBaseImage, loadDataUrlAsBaseImage]);

  // 클립보드 이벤트(DataTransfer)에서 이미지 추출 (PC Ctrl+V, iPad Cmd+V, 3손가락 붙여넣기, 터치 붙여넣기 칸 공용)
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

  // 전역 Ctrl+V / iPad Cmd+V / 3손가락 제스처 붙여넣기 지원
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

  // 아이패드 Safari & PC 버튼 붙여넣기 (WebKit 사용자 제스처 유지를 위해 첫 줄에서 즉시 clipboard.read 호출!)
  const handlePasteButtonClick = async () => {
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') {
        setShowTouchPasteBox(true);
        setTimeout(() => touchPasteBoxRef.current?.focus(), 50);
        showMsg('📲 아래 노란 칸을 한 번 터치(또는 길게 터치)한 뒤 [붙여넣기]를 눌러주세요!');
        return;
      }

      // 주의: Safari/iPadOS에서는 클릭 직후 동기적으로 clipboard.read()를 호출해야 네이티브 [붙여넣기] 팝업이 뜹니다!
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
      showMsg('클립보드에 복사된 캡처 이미지가 없습니다. 아이패드 캡처 후 [복사 및 삭제]를 먼저 눌러주세요.', true);
    } catch {
      // iPad Chrome(CriOS) 또는 인앱 브라우저에서 clipboard.read가 차단된 경우 터치 붙여넣기 칸 자동 오픈!
      setShowTouchPasteBox(true);
      setTimeout(() => touchPasteBoxRef.current?.focus(), 50);
      showMsg('📲 아래 노란 붙여넣기 칸을 터치(또는 길게 터치)하여 [붙여넣기]를 눌러주세요!');
    }
  };

  // iPad 터치 붙여넣기 칸에 WebKit이 <img> 태그를 직접 삽입한 경우까지 완벽 포착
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

  // 아이패드 캡처 미리보기 드래그 & Split View 드래그 앤 드롭 완벽 지원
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
    const imgAspect = img.naturalHeight / img.naturalWidth;
    const prev = bgLayoutRef.current;
    const prevHNorm = prev.wNorm * imgAspect;
    const cx = prev.x + prev.wNorm / 2;
    const cy = prev.y + prevHNorm / 2;

    const nextWNorm = maxWNorm * (pct / 100);
    const nextHNorm = nextWNorm * imgAspect;
    bgLayoutRef.current = {
      x: cx - nextWNorm / 2,
      y: Math.max(0, cy - nextHNorm / 2),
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

  const onPointerDown = (e) => {
    // 애플펜슬 / S펜이 감지되면 자동으로 손바닥 무시(펜 전용 모드) 활성화!
    if (e.pointerType === 'pen' && !penOnlyMode) {
      setPenOnlyMode(true);
    }

    // 펜 전용(손바닥 무시) 모드에서 손바닥/손가락 터치는 사진 이동 모드가 아닐 때 무시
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

    // ✋ 사진 위치 이동 모드일 때: 펜 필기 대신 배경 사진을 드래그 이동!
    if (moveBgMode && baseImageRef.current) {
      const r = canvas.getBoundingClientRect();
      bgDragRef.current = {
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        rectW: r.width || 1,
        startX: bgLayoutRef.current.x,
        startY: bgLayoutRef.current.y,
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
      bgLayoutRef.current = {
        ...bgLayoutRef.current,
        x: drag.startX + dxNorm,
        y: drag.startY + dyNorm,
      };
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

  // 깨끗한 배경+필기 합본 캔버스 생성 (파란 이동 가이드선 제외)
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

    // OCR용 캔버스: 펜 필기가 있으면 배경 사진은 빼고 투명 필기 레이어(inkCanvas)만 흰 바탕에 합성!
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

    // 제출 미리보기용 캔버스: 배경 사진 + 펜 필기 합본 보존 (선생님 확인용)
    const compositeCanvas = buildCompositeCanvas(inkCanvas, hasBg, hasInk);

    setIsRecognizing(true);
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

  // 2. ✍️ 필기 넣기 (배경 사진 + 그린 손글씨 합본 그대로 삽입)
  const handleDirectInsert = () => {
    const inkCanvas = canvasRef.current;
    if (!inkCanvas) return;

    const hasInk = checkCanvasHasInk(inkCanvas);
    const hasBg = Boolean(baseImageRef.current);

    if (!hasInk && !hasBg) {
      showMsg('먼저 화면에 수식이나 글씨를 작성해주세요.', true);
      return;
    }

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
              style={{ width: '90px' }}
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

          {/* 아이패드 굿노트 스타일 배경 사진 배치·이동·크기 조절 바 */}
          {hasBaseImage && (
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              flexWrap: 'wrap',
              backgroundColor: '#F1F5F9',
              border: '1px solid #CBD5E1',
              borderRadius: '8px',
              padding: '6px 10px'
            }}>
              <span style={{ fontSize: '12px', fontWeight: 'bold', color: '#334155' }}>🖼️ 사진 배치:</span>
              <button
                type="button"
                onClick={() => { setMoveBgMode(false); applyBgPreset('top'); redrawBg(); }}
                className={`mathink-tool ${bgPreset === 'top' && !moveBgMode ? 'active' : ''}`}
                style={{ fontSize: '12px', padding: '4px 8px' }}
              >
                ⬆️ 상단(아래 여백)
              </button>
              <button
                type="button"
                onClick={() => { setMoveBgMode(false); applyBgPreset('left'); redrawBg(); }}
                className={`mathink-tool ${bgPreset === 'left' && !moveBgMode ? 'active' : ''}`}
                style={{ fontSize: '12px', padding: '4px 8px' }}
              >
                ⬅️ 좌측(우측 여백)
              </button>
              <button
                type="button"
                onClick={() => { setMoveBgMode(false); applyBgPreset('full'); redrawBg(); }}
                className={`mathink-tool ${bgPreset === 'full' && !moveBgMode ? 'active' : ''}`}
                style={{ fontSize: '12px', padding: '4px 8px' }}
              >
                ⛶ 꽉차게
              </button>
              <button
                type="button"
                onClick={() => setMoveBgMode((v) => !v)}
                className={`mathink-tool ${moveBgMode ? 'active' : ''}`}
                style={{
                  fontSize: '12px',
                  padding: '4px 8px',
                  backgroundColor: moveBgMode ? '#DBEAFE' : '#fff',
                  borderColor: moveBgMode ? '#2563EB' : '#cbd5e1',
                  color: moveBgMode ? '#1D4ED8' : '#334155'
                }}
              >
                {moveBgMode ? '✋ 사진 이동중 (완료시 펜 클릭)' : '✋ 사진 이동'}
              </button>

              <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                <span style={{ fontSize: '12px', color: '#475569' }}>크기 {bgScalePct}%</span>
                <input
                  type="range"
                  min="25"
                  max="130"
                  value={bgScalePct}
                  onChange={(e) => handleBgScaleChange(e.target.value)}
                  style={{ width: '80px' }}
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
              style={{ cursor: moveBgMode ? 'grab' : 'crosshair' }}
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
