import React, { useState, useEffect, useRef, useCallback } from 'react';
import './MathInkComponent.css';

const PEN_DEFAULT = 4;
const MAX_STROKES = 500;

export default function MathInkComponent({ onInsert, onCancel, geminiApiKey, aiConfig }) {
  const canvasRef = useRef(null);

  const [isExpanded, setIsExpanded] = useState(false);
  const [isRecognizing, setIsRecognizing] = useState(false);
  const [msg, setMsg] = useState({ text: '', isErr: false });
  const [eraser, setEraser] = useState(false);
  const [penSize, setPenSize] = useState(PEN_DEFAULT);
  const [eraserSize, setEraserSize] = useState(20);
  const [penColor, setPenColor] = useState('#000000');
  const [hasBaseImage, setHasBaseImage] = useState(false);
  const bgFileInputRef = useRef(null);

  // Drawing state refs
  const strokesRef = useRef([]);
  const baseImageRef = useRef(null);
  const isDrawingRef = useRef(false);
  const currentStrokeRef = useRef(null);

  const showMsg = (text, isErr = false) => setMsg({ text, isErr });

  const drawStroke = useCallback((ctx, s) => {
    ctx.strokeStyle = s.color;
    ctx.lineWidth = s.size;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    s.points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.stroke();
  }, []);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const CW = canvas.width;
    const CH = canvas.height;
    
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, CW, CH);
    
    const baseImg = baseImageRef.current;
    if (baseImg) {
      const scale = Math.min(CW / baseImg.naturalWidth, CH / baseImg.naturalHeight);
      const w = baseImg.naturalWidth * scale;
      const h = baseImg.naturalHeight * scale;
      ctx.drawImage(baseImg, (CW - w) / 2, (CH - h) / 2, w, h);
    }
    for (const s of strokesRef.current) drawStroke(ctx, s);
  }, [drawStroke]);

  useEffect(() => {
    redraw();
  }, [redraw]);

  const clearCanvas = () => {
    strokesRef.current = [];
    baseImageRef.current = null;
    setHasBaseImage(false);
    redraw();
    setMsg({ text: '', isErr: false });
  };

  const clearBackgroundOnly = () => {
    baseImageRef.current = null;
    setHasBaseImage(false);
    redraw();
    showMsg('배경 이미지만 제거되었습니다. (작성한 필기는 유지됩니다)');
  };

  const loadBlobAsBaseImage = useCallback((blob) => {
    if (!blob) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        baseImageRef.current = img;
        setHasBaseImage(true);
        redraw();
        showMsg('📌 배경 이미지가 삽입되었습니다. 위에 바로 필기하세요! (자동인식·채점 시 배경은 자동 제외됩니다)');
      };
      img.onerror = () => showMsg('이미지를 불러오지 못했습니다.', true);
      img.src = ev.target.result;
    };
    reader.readAsDataURL(blob);
  }, [redraw]);

  // Ctrl+V 클립보드 이미지 붙여넣기 지원
  useEffect(() => {
    const handleWindowPaste = (e) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        if (items[i].type && items[i].type.startsWith('image/')) {
          const blob = items[i].getAsFile();
          if (blob) {
            e.preventDefault();
            loadBlobAsBaseImage(blob);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', handleWindowPaste);
    return () => window.removeEventListener('paste', handleWindowPaste);
  }, [loadBlobAsBaseImage]);

  const handlePasteButtonClick = async () => {
    try {
      if (!navigator.clipboard || !navigator.clipboard.read) {
        showMsg('이 브라우저는 버튼 붙여넣기를 지원하지 않습니다. Ctrl+V 또는 [🖼️ 사진 깔기]를 사용해주세요.', true);
        return;
      }
      const clipItems = await navigator.clipboard.read();
      for (const item of clipItems) {
        const imgType = item.types.find(t => t.startsWith('image/'));
        if (imgType) {
          const blob = await item.getType(imgType);
          loadBlobAsBaseImage(blob);
          return;
        }
      }
      showMsg('클립보드에 복사된 이미지가 없습니다. 먼저 화면을 캡처(Win+Shift+S 등)해주세요.', true);
    } catch (err) {
      showMsg('클립보드 접근 권한이 없거나 이미지가 없습니다. 키보드 Ctrl+V 또는 [🖼️ 사진 깔기]를 이용해주세요.', true);
    }
  };

  const handleBgFileChange = (e) => {
    const file = e.target.files?.[0];
    if (file) {
      loadBlobAsBaseImage(file);
    }
    e.target.value = '';
  };

  const handleCanvasDrop = (e) => {
    e.preventDefault();
    const file = Array.from(e.dataTransfer?.files || []).find(f => f.type.startsWith('image/'));
    if (file) {
      loadBlobAsBaseImage(file);
    }
  };

  const getXY = (e) => {
    const canvas = canvasRef.current;
    const r = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - r.left) * (canvas.width / r.width),
      y: (e.clientY - r.top) * (canvas.height / r.height),
    };
  };

  const onPointerDown = (e) => {
    e.preventDefault();
    const canvas = canvasRef.current;
    canvas.setPointerCapture(e.pointerId);
    isDrawingRef.current = true;
    currentStrokeRef.current = {
      points: [getXY(e)],
      size: eraser ? eraserSize : penSize,
      color: eraser ? '#ffffff' : penColor,
    };
    strokesRef.current.push(currentStrokeRef.current);
    if (strokesRef.current.length > MAX_STROKES) strokesRef.current.shift();
    drawStroke(canvas.getContext('2d'), currentStrokeRef.current);
  };

  const onPointerMove = (e) => {
    if (!isDrawingRef.current) return;
    const p = getXY(e);
    const stroke = currentStrokeRef.current;
    const prev = stroke.points[stroke.points.length - 1];
    stroke.points.push(p);
    drawStroke(canvasRef.current.getContext('2d'), { ...stroke, points: [prev, p] });
  };

  const onPointerUp = () => {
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

  // 1. ✨ 손글씨 수식 자동인식 (배경 사진이 있어도 펜 필기가 있으면 배경을 제외한 순수 필기만 LaTeX 변환!)
  const handleAutoRecognize = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const hasStrokes = strokesRef.current.length > 0;
    const hasBg = Boolean(baseImageRef.current);

    if (!hasStrokes && !hasBg) {
      showMsg('먼저 화면에 수식이나 글씨를 작성해주세요.', true);
      return;
    }

    // OCR용 캔버스: 펜 필기가 있으면 배경 그림을 빼고 오직 학생이 쓴 필기 획(strokes)만 흰 바탕에 렌더링!
    const ocrCanvas = document.createElement('canvas');
    ocrCanvas.width = canvas.width;
    ocrCanvas.height = canvas.height;
    const ocrCtx = ocrCanvas.getContext('2d');
    ocrCtx.fillStyle = '#FFFFFF';
    ocrCtx.fillRect(0, 0, ocrCanvas.width, ocrCanvas.height);
    if (hasStrokes) {
      for (const s of strokesRef.current) drawStroke(ocrCtx, s);
    } else {
      ocrCtx.drawImage(canvas, 0, 0);
    }
    const base64ForOcr = ocrCanvas.toDataURL('image/jpeg', 0.9);

    // 제출 미리보기용 캔버스: 배경 도형 + 필기 합본 보존 (선생님 확인용)
    const compositeCanvas = document.createElement('canvas');
    compositeCanvas.width = canvas.width;
    compositeCanvas.height = canvas.height;
    const compCtx = compositeCanvas.getContext('2d');
    compCtx.fillStyle = '#FFFFFF';
    compCtx.fillRect(0, 0, compositeCanvas.width, compositeCanvas.height);
    compCtx.drawImage(canvas, 0, 0);

    setIsRecognizing(true);
    showMsg(hasStrokes && hasBg
      ? '⚡ 배경 그림을 제외하고 순수 필기만 LaTeX 수식으로 변환 중입니다...'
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

  // 2. ✍️ 필기 넣기 (그린 손글씨 그대로 바로 삽입)
  const handleDirectInsert = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (strokesRef.current.length === 0 && !baseImageRef.current) {
      showMsg('먼저 화면에 수식이나 글씨를 작성해주세요.', true);
      return;
    }

    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = canvas.width;
    exportCanvas.height = canvas.height;
    const ctx = exportCanvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);
    ctx.drawImage(canvas, 0, 0);
    onInsert(exportCanvas.toDataURL('image/png'), null);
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
          {/* Top Primary Action Buttons */}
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
        <div className="mathink-panel" style={{ padding: '14px', gap: '12px' }}>
          {/* Toolbar */}
          <div className="mathink-toolbar" style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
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
              title="복사한 캡처 이미지 붙여넣기 (단축키: Ctrl+V)"
            >
              📋 붙여넣기(Ctrl+V)
            </button>
            <button
              type="button"
              onClick={() => bgFileInputRef.current?.click()}
              className="mathink-tool"
              title="문제/도형 이미지를 배경으로 깔고 그 위에 필기"
            >
              🖼️ 사진 깔기
            </button>
            {hasBaseImage && (
              <button
                type="button"
                onClick={clearBackgroundOnly}
                className="mathink-tool"
                style={{ color: '#DC2626', borderColor: '#FCA5A5' }}
                title="필기는 남기고 배경 이미지만 지웁니다"
              >
                ✕ 배경만 제거
              </button>
            )}
            
            <div style={{ borderLeft: '1px solid #ccc', height: '24px', margin: '0 4px' }}></div>
            
            {/* Color Selector */}
            <div style={{ display: 'flex', gap: '6px' }}>
              <button 
                onClick={() => { setPenColor('#000000'); setEraser(false); }}
                style={{ width: '24px', height: '24px', borderRadius: '50%', backgroundColor: '#000000', border: penColor === '#000000' && !eraser ? '2px solid #2196F3' : '2px solid transparent', cursor: 'pointer', padding: 0 }}
                title="검은색"
              />
              <button 
                onClick={() => { setPenColor('#FF3B30'); setEraser(false); }}
                style={{ width: '24px', height: '24px', borderRadius: '50%', backgroundColor: '#FF3B30', border: penColor === '#FF3B30' && !eraser ? '2px solid #2196F3' : '2px solid transparent', cursor: 'pointer', padding: 0 }}
                title="빨간색"
              />
              <button 
                onClick={() => { setPenColor('#007AFF'); setEraser(false); }}
                style={{ width: '24px', height: '24px', borderRadius: '50%', backgroundColor: '#007AFF', border: penColor === '#007AFF' && !eraser ? '2px solid #2196F3' : '2px solid transparent', cursor: 'pointer', padding: 0 }}
                title="파란색"
              />
            </div>

            <div style={{ borderLeft: '1px solid #ccc', height: '24px', margin: '0 4px' }}></div>

            {/* Pen & Eraser Selection */}
            <button 
              onClick={() => setEraser(false)} 
              className={`mathink-tool ${!eraser ? 'active' : ''}`}
              style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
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
              onClick={() => setEraser(true)} 
              className={`mathink-tool ${eraser ? 'active' : ''}`}
            >
              🧹 지우개
            </button>
            
            <div style={{ flex: 1 }}></div>

            <label className="mathink-tool-label" style={{ fontSize: '13px', color: '#555' }}>
              {eraser ? '지우개 크기' : '펜 굵기'}
            </label>
            <input 
              type="range" 
              min="1" 
              max={eraser ? "50" : "18"} 
              value={eraser ? eraserSize : penSize} 
              onChange={(e) => eraser ? setEraserSize(Number(e.target.value)) : setPenSize(Number(e.target.value))} 
            />
          </div>

          {/* Drawing Canvas Area */}
          <div 
            className="mathink-canvas-wrap"
            onDragOver={(e) => e.preventDefault()}
            onDrop={handleCanvasDrop}
            style={{ width: '100%', borderRadius: '10px', border: '2px solid #cbd5e1' }}
          >
            <canvas
              ref={canvasRef}
              width="1200"
              height={isExpanded ? "850" : "700"}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              className="mathink-draw-canvas"
            />
          </div>

          {msg.text && (
            <p className={`mathink-msg ${msg.isErr ? 'err' : ''}`} style={{ textAlign: 'center', margin: '4px 0', fontSize: '13px', fontWeight: 'bold' }}>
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
