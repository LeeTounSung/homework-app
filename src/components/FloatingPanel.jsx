import React, { useState, useRef, useEffect, useCallback } from 'react';

const MIN_WIDTH = 280;
const MIN_HEIGHT = 180;
const MAX_VIEWPORT_RATIO = 0.92;
const HEADER_HEIGHT = 44;

function getViewport() {
  if (typeof window === 'undefined') {
    return { width: 1280, height: 800 };
  }
  return {
    width: window.innerWidth,
    height: window.innerHeight,
  };
}

function clampSize(width, height, viewport) {
  const maxWidth = Math.max(1, Math.floor(viewport.width * MAX_VIEWPORT_RATIO));
  const maxHeight = Math.max(1, Math.floor(viewport.height * MAX_VIEWPORT_RATIO));
  const minWidth = Math.min(MIN_WIDTH, maxWidth);
  const minHeight = Math.min(MIN_HEIGHT, maxHeight);

  return {
    width: Math.min(Math.max(width, minWidth), maxWidth),
    height: Math.min(Math.max(height, minHeight), maxHeight),
  };
}

function clampPosition(x, y, width, height, viewport) {
  const maxX = Math.max(0, viewport.width - width);
  const maxY = Math.max(0, viewport.height - height);

  return {
    x: Math.min(Math.max(x, 0), maxX),
    y: Math.min(Math.max(y, 0), maxY),
  };
}

export function FloatingPanel({
  isOpen = false,
  onClose,
  title = '플로팅 창',
  initialX = 24,
  initialY = 24,
  initialWidth = 420,
  initialHeight = 360,
  children,
}) {
  const [size, setSize] = useState(() => {
    const vp = getViewport();
    return clampSize(initialWidth, initialHeight, vp);
  });

  const [position, setPosition] = useState(() => {
    const vp = getViewport();
    const clamped = clampSize(initialWidth, initialHeight, vp);
    return clampPosition(initialX, initialY, clamped.width, clamped.height, vp);
  });

  const [isMinimized, setIsMinimized] = useState(false);
  const [interactionMode, setInteractionMode] = useState(null); // 'drag' | 'resize' | null
  const [hoveredBtn, setHoveredBtn] = useState(null); // 'minimize' | 'close' | null

  const interactionRef = useRef({
    mode: null,
    pointerId: null,
    startClientX: 0,
    startClientY: 0,
    startX: 0,
    startY: 0,
    startWidth: 0,
    startHeight: 0,
  });

  const panelRef = useRef(null);
  const isMinimizedRef = useRef(isMinimized);
  isMinimizedRef.current = isMinimized;

  const sizeRef = useRef(size);
  sizeRef.current = size;

  const positionRef = useRef(position);
  positionRef.current = position;

  const syncToViewport = useCallback((minimizedFlag) => {
    const vp = getViewport();
    const nextSize = clampSize(sizeRef.current.width, sizeRef.current.height, vp);
    const effectiveHeight = minimizedFlag ? HEADER_HEIGHT : nextSize.height;
    const nextPos = clampPosition(
      positionRef.current.x,
      positionRef.current.y,
      nextSize.width,
      effectiveHeight,
      vp
    );
    setSize(nextSize);
    setPosition(nextPos);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    syncToViewport(isMinimizedRef.current);

    const handleWindowResize = () => {
      syncToViewport(isMinimizedRef.current);
    };

    window.addEventListener('resize', handleWindowResize);
    return () => {
      window.removeEventListener('resize', handleWindowResize);
    };
  }, [isOpen, syncToViewport]);

  const stopInteraction = useCallback(() => {
    interactionRef.current.mode = null;
    interactionRef.current.pointerId = null;
    setInteractionMode(null);
  }, []);

  useEffect(() => {
    if (!interactionMode) return;

    const handlePointerMove = (e) => {
      const state = interactionRef.current;
      if (!state.mode || e.pointerId !== state.pointerId) return;

      const vp = getViewport();
      const dx = e.clientX - state.startClientX;
      const dy = e.clientY - state.startClientY;

      if (state.mode === 'drag') {
        const effectiveHeight = isMinimizedRef.current
          ? HEADER_HEIGHT
          : sizeRef.current.height;
        const nextPos = clampPosition(
          state.startX + dx,
          state.startY + dy,
          sizeRef.current.width,
          effectiveHeight,
          vp
        );
        setPosition(nextPos);
      } else if (state.mode === 'resize') {
        const maxViewportW = Math.max(1, Math.floor(vp.width * MAX_VIEWPORT_RATIO));
        const maxViewportH = Math.max(1, Math.floor(vp.height * MAX_VIEWPORT_RATIO));
        const maxAllowedW = Math.min(maxViewportW, Math.max(1, vp.width - state.startX));
        const maxAllowedH = Math.min(maxViewportH, Math.max(1, vp.height - state.startY));
        const minW = Math.min(MIN_WIDTH, maxAllowedW);
        const minH = Math.min(MIN_HEIGHT, maxAllowedH);

        const nextWidth = Math.min(Math.max(state.startWidth + dx, minW), maxAllowedW);
        const nextHeight = Math.min(Math.max(state.startHeight + dy, minH), maxAllowedH);
        setSize({ width: nextWidth, height: nextHeight });
      }
    };

    const handlePointerUpOrCancel = (e) => {
      if (e.pointerId !== interactionRef.current.pointerId) return;
      stopInteraction();
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerup', handlePointerUpOrCancel);
    window.addEventListener('pointercancel', handlePointerUpOrCancel);

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUpOrCancel);
      window.removeEventListener('pointercancel', handlePointerUpOrCancel);
    };
  }, [interactionMode, stopInteraction]);

  useEffect(() => {
    if (!isOpen && interactionRef.current.mode) {
      stopInteraction();
    }
  }, [isOpen, stopInteraction]);

  const handleHeaderPointerDown = (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target && typeof e.target.closest === 'function' && e.target.closest('button')) {
      return;
    }

    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unsupported in the current environment
    }

    interactionRef.current = {
      mode: 'drag',
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startX: positionRef.current.x,
      startY: positionRef.current.y,
      startWidth: sizeRef.current.width,
      startHeight: sizeRef.current.height,
    };
    setInteractionMode('drag');
  };

  const handleResizePointerDown = (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unsupported in the current environment
    }

    interactionRef.current = {
      mode: 'resize',
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startX: positionRef.current.x,
      startY: positionRef.current.y,
      startWidth: sizeRef.current.width,
      startHeight: sizeRef.current.height,
    };
    setInteractionMode('resize');
  };

  const handleToggleMinimize = useCallback(() => {
    const nextMinimized = !isMinimizedRef.current;
    setIsMinimized(nextMinimized);
    if (!nextMinimized) {
      const vp = getViewport();
      const clampedSize = clampSize(sizeRef.current.width, sizeRef.current.height, vp);
      const clampedPos = clampPosition(
        positionRef.current.x,
        positionRef.current.y,
        clampedSize.width,
        clampedSize.height,
        vp
      );
      setSize(clampedSize);
      setPosition(clampedPos);
    }
  }, []);

  const handleHeaderDoubleClick = (e) => {
    if (e.target && typeof e.target.closest === 'function' && e.target.closest('button')) {
      return;
    }
    handleToggleMinimize();
  };

  if (!isOpen) {
    return null;
  }

  const isInteracting = interactionMode !== null;
  const activeBorderColor = isInteracting ? '#38BDF8' : '#334155';

  const panelStyle = {
    position: 'fixed',
    left: `${position.x}px`,
    top: `${position.y}px`,
    width: `${size.width}px`,
    height: isMinimized ? `${HEADER_HEIGHT}px` : `${size.height}px`,
    zIndex: 9500,
    display: 'flex',
    flexDirection: 'column',
    backgroundColor: '#141927',
    color: '#F1F5F9',
    border: `1px solid ${activeBorderColor}`,
    borderRadius: '12px',
    boxShadow: isInteracting
      ? '0 20px 48px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(56, 189, 248, 0.45)'
      : '0 16px 40px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(56, 189, 248, 0.12)',
    overflow: 'hidden',
    boxSizing: 'border-box',
    userSelect: isInteracting ? 'none' : 'auto',
    WebkitUserSelect: isInteracting ? 'none' : 'auto',
    transition: isInteracting ? 'none' : 'border-color 150ms ease, box-shadow 150ms ease',
  };

  const headerStyle = {
    height: `${HEADER_HEIGHT}px`,
    minHeight: `${HEADER_HEIGHT}px`,
    padding: '0 10px 0 14px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    backgroundColor: '#1A2234',
    borderBottom: isMinimized ? 'none' : '1px solid #334155',
    cursor: interactionMode === 'drag' ? 'grabbing' : 'grab',
    touchAction: 'none',
    userSelect: 'none',
    WebkitUserSelect: 'none',
    boxSizing: 'border-box',
    flexShrink: 0,
  };

  const titleWrapStyle = {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    minWidth: 0,
    flex: 1,
  };

  const accentDotStyle = {
    width: '8px',
    height: '8px',
    borderRadius: '50%',
    backgroundColor: '#38BDF8',
    boxShadow: '0 0 8px rgba(56, 189, 248, 0.65)',
    flexShrink: 0,
  };

  const titleStyle = {
    fontSize: '13px',
    fontWeight: 600,
    color: '#E2E8F0',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    letterSpacing: '-0.01em',
  };

  const actionsStyle = {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    flexShrink: 0,
  };

  const getButtonStyle = (type) => {
    const isHovered = hoveredBtn === type;
    const isClose = type === 'close';
    return {
      width: '28px',
      height: '28px',
      padding: 0,
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isHovered
        ? isClose
          ? 'rgba(239, 68, 68, 0.2)'
          : 'rgba(56, 189, 248, 0.16)'
        : 'rgba(51, 65, 85, 0.45)',
      color: isHovered ? (isClose ? '#FCA5A5' : '#38BDF8') : '#CBD5E1',
      border: `1px solid ${
        isHovered
          ? isClose
            ? 'rgba(248, 113, 113, 0.55)'
            : '#38BDF8'
          : '#334155'
      }`,
      borderRadius: '6px',
      fontSize: '13px',
      lineHeight: 1,
      cursor: 'pointer',
      outline: 'none',
      transition: 'background-color 120ms ease, color 120ms ease, border-color 120ms ease',
    };
  };

  const bodyStyle = {
    flex: 1,
    minHeight: 0,
    display: isMinimized ? 'none' : 'block',
    overflow: 'auto',
    WebkitOverflowScrolling: 'touch',
    position: 'relative',
    backgroundColor: '#141927',
    boxSizing: 'border-box',
    pointerEvents: isInteracting ? 'none' : 'auto',
  };

  const resizeHandleStyle = {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: '24px',
    height: '24px',
    display: isMinimized ? 'none' : 'flex',
    alignItems: 'flex-end',
    justifyContent: 'flex-end',
    padding: '4px',
    cursor: 'nwse-resize',
    touchAction: 'none',
    userSelect: 'none',
    WebkitUserSelect: 'none',
    zIndex: 2,
    boxSizing: 'border-box',
    background:
      'linear-gradient(135deg, transparent 50%, rgba(56, 189, 248, 0.14) 50%)',
    borderBottomRightRadius: '11px',
  };

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label={title}
      style={panelStyle}
    >
      <div
        style={headerStyle}
        onPointerDown={handleHeaderPointerDown}
        onDoubleClick={handleHeaderDoubleClick}
      >
        <div style={titleWrapStyle}>
          <span aria-hidden="true" style={accentDotStyle} />
          <span style={titleStyle}>{title}</span>
        </div>

        <div style={actionsStyle}>
          <button
            type="button"
            style={getButtonStyle('minimize')}
            aria-label={isMinimized ? '창 펼치기' : '창 접기'}
            title={isMinimized ? '펼치기' : '접기'}
            onPointerDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onMouseEnter={() => setHoveredBtn('minimize')}
            onMouseLeave={() => setHoveredBtn(null)}
            onClick={handleToggleMinimize}
          >
            {isMinimized ? '▢' : '—'}
          </button>

          <button
            type="button"
            style={getButtonStyle('close')}
            aria-label="창 닫기"
            title="닫기"
            onPointerDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onMouseEnter={() => setHoveredBtn('close')}
            onMouseLeave={() => setHoveredBtn(null)}
            onClick={() => {
              if (typeof onClose === 'function') {
                onClose();
              }
            }}
          >
            ✕
          </button>
        </div>
      </div>

      <div style={bodyStyle}>{children}</div>

      <div
        role="separator"
        aria-label="창 크기 조절"
        title="드래그하여 크기 조절"
        style={resizeHandleStyle}
        onPointerDown={handleResizePointerDown}
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 12 12"
          fill="none"
          aria-hidden="true"
          style={{ display: 'block', pointerEvents: 'none' }}
        >
          <path
            d="M11 3L3 11M11 7L7 11M11 10.5L10.5 11"
            stroke={interactionMode === 'resize' ? '#38BDF8' : '#64748B'}
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      </div>
    </div>
  );
}

export default FloatingPanel;
