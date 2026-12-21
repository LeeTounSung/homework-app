import React, { useEffect, useMemo, useState } from 'react';

const NODES = [
  { id: 'n10', tier: 1, label: '개념 이해', sub: '1단계 · 정의 이해', x: 30, y: 110, r: 12.5 },
  { id: 'n9',  tier: 1, label: '기본 유형', sub: '1단계 · 필수 유형', x: 76, y: 110, r: 13.5 },
  { id: 'n7',  tier: 2, label: '그래프 해석', sub: '2단계 · 표상/시각화', x: 128, y: 60, r: 14 },
  { id: 'n6',  tier: 2, label: '개념 통합', sub: '2단계 · 개념 연결', x: 168, y: 110, r: 16.5 },
  { id: 'n8',  tier: 2, label: '연산 숙련', sub: '2단계 · 식 전개/속도', x: 128, y: 160, r: 14 },
  { id: 'n4',  tier: 3, label: '문제 모델링', sub: '3단계 · 식 세우기', x: 214, y: 60, r: 14 },
  { id: 'g0',  tier: 3, label: '심화 전환', sub: '3단계 · 발상 전환', x: 244, y: 110, r: 12, diamond: true },
  { id: 'n5',  tier: 3, label: '조건 검증', sub: '3단계 · 경계/엄밀성', x: 214, y: 160, r: 14 },
  { id: 'n2',  tier: 4, label: '고난도 추론', sub: '4단계 · 낯선 조건', x: 288, y: 63, r: 13.5 },
  { id: 'n3',  tier: 4, label: '경우 분류', sub: '4단계 · 논리적 검증', x: 288, y: 157, r: 13.5 },
  { id: 'n1',  tier: 4, label: '최상위 완성', sub: '4단계 · 종합 사고', x: 334, y: 110, r: 14.5 },
];

const NODE_BY_ID = Object.fromEntries(NODES.map((n) => [n.id, n]));

// Subject-aware label skins (keeps 11-node structure simple while matching subject semantics)
const SUBJECT_NODE_SKINS = {
  '공통수학1': {
    n7: { label: '조건·식 해석', sub: '2단계 · 식 변형/구조' },
    n8: { label: '대수 연산', sub: '2단계 · 전개/계산 속도' },
  },
  '확률과 통계': {
    n7: { label: '상황 구조화', sub: '2단계 · 표/수형도 해석' },
    n8: { label: '계산 정확도', sub: '2단계 · 경우/확률 연산' },
  },
  '확통': {
    n7: { label: '상황 구조화', sub: '2단계 · 표/수형도 해석' },
    n8: { label: '계산 정확도', sub: '2단계 · 경우/확률 연산' },
  },
  '기하': {
    n7: { label: '도형·작도 해석', sub: '2단계 · 기하 성질 시각화' },
    n8: { label: '좌표·벡터 계산', sub: '2단계 · 성분/대수 연산' },
  },
};

function getSkinnedNodes(subjectName) {
  const skin = SUBJECT_NODE_SKINS[subjectName];
  if (!skin) return NODES;
  return NODES.map((n) => (skin[n.id] ? { ...n, ...skin[n.id] } : n));
}

const TIER_COLUMNS = [
  { tier: 1, label: '1단계 기초', x: 53 },
  { tier: 2, label: '2단계 응용', x: 146 },
  { tier: 3, label: '3단계 심화', x: 229 },
  { tier: 4, label: '4단계 최상위', x: 311 },
];

const BASE_EDGES = [
  ['n10', 'n9'], ['n10', 'n8'], ['n10', 'n7'],
  ['n9', 'n8'], ['n9', 'n7'], ['n9', 'n6'],
  ['n8', 'n7'], ['n8', 'n6'], ['n7', 'n6'],
  ['n8', 'n5'], ['n7', 'n4'],
  ['n6', 'n5'], ['n6', 'n4'], ['n6', 'g0'],
  ['n5', 'n4'], ['n5', 'g0'], ['n4', 'g0'],
  ['n5', 'n3'], ['n4', 'n2'],
  ['g0', 'n3'], ['g0', 'n2'],
  ['n3', 'n2'], ['n3', 'n1'], ['n2', 'n1'],
];

const STATUS_META = {
  done: { label: '통과', bg: 'rgba(76, 175, 80, 0.16)', color: '#81C784', border: 'rgba(76, 175, 80, 0.35)' },
  active: { label: '현재 단계', bg: 'rgba(255, 215, 0, 0.16)', color: '#FFD700', border: 'rgba(255, 215, 0, 0.4)' },
  next: { label: '진행 중', bg: 'rgba(245, 158, 11, 0.15)', color: '#FBBF24', border: 'rgba(245, 158, 11, 0.35)' },
  locked: { label: '잠김', bg: 'rgba(148, 163, 184, 0.12)', color: '#94A3B8', border: 'rgba(148, 163, 184, 0.25)' },
};

const LOCK_GUIDES = {
  1: '교과서 기본 정의와 대표 유형 풀이부터 시작하는 구간입니다.',
  2: '1단계(개념 이해·기본 유형)를 안정적으로 통과하면 2단계 응용 구간이 열립니다.',
  3: '2단계(그래프 해석·연산 숙련·개념 통합)를 고르게 통과하면 3단계 심화 구간이 열립니다.',
  4: '3단계(문제 모델링·조건 검증·심화 전환)를 통과하면 4단계 최상위 구간이 열립니다.',
};

function getLockGuide(tier, nodeMap = NODE_BY_ID) {
  const m = nodeMap || NODE_BY_ID;
  if (tier === 1) return LOCK_GUIDES[1];
  if (tier === 2) return `1단계(${m.n10.label}·${m.n9.label})를 안정적으로 통과하면 2단계 응용 구간이 열립니다.`;
  if (tier === 3) return `2단계(${m.n7.label}·${m.n8.label}·${m.n6.label})를 고르게 통과하면 3단계 심화 구간이 열립니다.`;
  if (tier === 4) return `3단계(${m.n4.label}·${m.n5.label}·${m.g0.label})를 통과하면 4단계 최상위 구간이 열립니다.`;
  return LOCK_GUIDES[tier] || '';
}

const DEFAULT_NOTES = {
  n10: '교과서 기본 정의와 성질을 차근차근 확인하는 시작 구간입니다.',
  n9:  '단원별 필수 대표 유형 풀이 흐름을 익히는 구간입니다.',
  n8:  '정확하고 빠른 식 전개와 계산 능력을 기르는 구간입니다.',
  n7:  '조건을 그래프와 그림으로 옮겨 해석하는 구간입니다.',
  n6:  '여러 개념을 하나의 문제 안에서 연결해 적용하는 핵심 구간입니다.',
  n5:  '정의역과 경계값 등 세부 조건을 꼼꼼히 확인하는 구간입니다.',
  n4:  '문제 상황을 함수식과 관계식으로 구조화하는 구간입니다.',
  g0:  '기초와 응용 역량이 균형을 이루면 자연스럽게 열리는 전환 구간입니다.',
  n3:  '조건을 여러 경우로 나누어 논리적으로 검증하는 심화 구간입니다.',
  n2:  '낯선 조건과 새로운 함수 구조를 스스로 추론하는 심화 구간입니다.',
  n1:  '고난도 문항을 하나의 흐름으로 완성하는 최상위 구간입니다.',
};

function makeWaitingMap(studentName, subjectName, unitLabel) {
  const skinned = getSkinnedNodes(subjectName);
  const nodeMap = Object.fromEntries(skinned.map((n) => [n.id, n]));
  const nodes = {};
  NODES.forEach((n) => {
    nodes[n.id] = {
      pct: 0,
      status: n.id === 'n10' ? 'active' : 'locked',
      note: n.id === 'n10' ? DEFAULT_NOTES.n10 : getLockGuide(n.tier, nodeMap),
    };
  });
  return {
    studentName: studentName || '학생',
    subject: subjectName || '수학',
    unitName: unitLabel || '전체',
    unlockedTier: 1,
    tier: 0,
    tierLabel: '대기',
    stageBadge: '진단 대기',
    summary: '단원별 진단 또는 채점 기록이 쌓이면 기본 단계부터 순차적으로 열립니다.',
    focus: 'n10',
    verticalLocked: true,
    activeEdges: [],
    nodes,
  };
}

function buildFallbackMap(studentName, stats) {
  const accuracy = stats && typeof stats.accuracy === 'number' ? stats.accuracy : 0;
  const graded = stats ? (stats.totalCorrect || 0) + (stats.totalIncorrect || 0) : 0;
  if (graded <= 0) {
    return makeWaitingMap(studentName, '수학', '전체');
  }
  const base = Math.max(45, Math.min(95, accuracy));
  const unlockedTier = base >= 80 ? 2 : 1;
  const pcts = {
    n10: Math.min(96, base + 10),
    n9: Math.min(94, base + 2),
    n8: unlockedTier >= 2 ? Math.max(40, base - 5) : 0,
    n7: unlockedTier >= 2 ? Math.max(35, base - 12) : 0,
    n6: unlockedTier >= 2 ? Math.max(30, base - 10) : 0,
    n5: 0, n4: 0, g0: 0, n3: 0, n2: 0, n1: 0,
  };
  const focus = unlockedTier >= 2 ? 'n6' : 'n9';
  const nodes = {};
  NODES.forEach((n) => {
    const pct = pcts[n.id];
    let status = 'locked';
    if (n.id === focus) status = 'active';
    else if (n.tier <= unlockedTier) {
      status = pct >= 76 ? 'done' : pct >= 35 ? 'next' : 'locked';
    }
    nodes[n.id] = {
      pct,
      status,
      note: status === 'locked' ? getLockGuide(n.tier, NODE_BY_ID) : DEFAULT_NOTES[n.id],
    };
  });
  return {
    studentName: studentName || '학생',
    subject: '수학',
    unitName: '전체',
    unlockedTier,
    tier: unlockedTier,
    tierLabel: `${unlockedTier}단계`,
    stageBadge: unlockedTier >= 2 ? '2단계 응용 진입' : '1단계 기초 진행',
    summary: '누적 채점 결과를 바탕으로 단계별 수학 역량 성장을 기록하고 있습니다.',
    focus,
    verticalLocked: unlockedTier < 3,
    activeEdges: unlockedTier >= 2 ? [['n9', 'n6'], ['n8', 'n6'], ['n7', 'n6']] : [['n10', 'n9']],
    nodes,
  };
}

function aggregateUnitsOverview(unitsObj, studentName, subjectName) {
  const entries = Object.entries(unitsObj || {});
  const started = entries.filter(([, u]) => {
    if (!u) return false;
    if ((u.tier || 0) > 0) return true;
    return Object.values(u.nodes || {}).some((nd) => (nd?.pct || 0) > 0);
  });

  if (started.length === 0) {
    return makeWaitingMap(studentName, subjectName, '전체');
  }

  const maxTier = Math.max(...started.map(([, u]) => u.unlockedTier || u.tier || 1));
  const leadUnit = [...started].sort((a, b) => (b[1].tier || 0) - (a[1].tier || 0))[0][1];

  const skinned = getSkinnedNodes(subjectName);
  const nodeMap = Object.fromEntries(skinned.map((n) => [n.id, n]));
  const nodes = {};
  NODES.forEach((n) => {
    const avgPct = Math.round(
      started.reduce((acc, [, u]) => acc + (u.nodes?.[n.id]?.pct || 0), 0) / started.length
    );
    let status = 'locked';
    if (n.tier <= maxTier) {
      if (n.id === leadUnit.focus) status = 'active';
      else if (avgPct >= 76) status = 'done';
      else if (avgPct >= 30 || n.tier === 1) status = 'next';
      else status = 'locked';
    }
    nodes[n.id] = {
      pct: n.tier <= maxTier ? avgPct : 0,
      status,
      note: status === 'locked' ? getLockGuide(n.tier, nodeMap) : (leadUnit.nodes?.[n.id]?.note || DEFAULT_NOTES[n.id]),
    };
  });

  return {
    studentName,
    subject: subjectName,
    unitName: '전체',
    unlockedTier: maxTier,
    tier: maxTier,
    tierLabel: `${maxTier}단계`,
    stageBadge: `${started.length}개 단원 종합`,
    summary: `진행 중인 ${started.length}개 단원 기준으로 집계된 현황입니다. 아래 단원을 누르면 단원별 해금 상태를 볼 수 있습니다.`,
    focus: leadUnit.focus || 'n9',
    verticalLocked: maxTier < 3,
    activeEdges: leadUnit.activeEdges || [],
    nodes,
  };
}

function getNodeVisual(status) {
  if (status === 'done') {
    return { fill: 'rgba(76, 175, 80, 0.22)', stroke: '#4CAF50', text: '#81C784', sw: 1.8 };
  }
  if (status === 'active') {
    return { fill: 'rgba(255, 215, 0, 0.24)', stroke: '#FFD700', text: '#FFD700', sw: 2.2 };
  }
  if (status === 'next') {
    return { fill: 'rgba(245, 158, 11, 0.14)', stroke: 'rgba(251, 191, 36, 0.72)', text: '#FBBF24', sw: 1.5 };
  }
  return { fill: 'rgba(30, 34, 48, 0.92)', stroke: 'rgba(148, 163, 184, 0.28)', text: '#64748B', sw: 1.2 };
}

function getUnitTierChipStyle(tier, active) {
  if (active) {
    return {
      border: '1px solid rgba(255, 215, 0, 0.55)',
      background: 'rgba(255, 215, 0, 0.14)',
      color: '#FFD700',
      badgeColor: '#FFD700',
    };
  }
  if (tier >= 3) {
    return {
      border: '1px solid rgba(76, 175, 80, 0.35)',
      background: 'rgba(20, 26, 30, 0.85)',
      color: '#D1FAE5',
      badgeColor: '#81C784',
    };
  }
  if (tier === 2) {
    return {
      border: '1px solid rgba(96, 165, 250, 0.32)',
      background: 'rgba(18, 22, 34, 0.85)',
      color: '#CBD5E1',
      badgeColor: '#93C5FD',
    };
  }
  if (tier === 1) {
    return {
      border: '1px solid rgba(251, 191, 36, 0.28)',
      background: 'rgba(22, 22, 30, 0.85)',
      color: '#CBD5E1',
      badgeColor: '#FBBF24',
    };
  }
  return {
    border: '1px solid rgba(148, 163, 184, 0.18)',
    background: 'rgba(18, 20, 28, 0.85)',
    color: '#8E96AA',
    badgeColor: '#64748B',
  };
}

export default function MathGrowthMap({ currentUser, isAdmin, stats }) {
  const [mapData, setMapData] = useState(null);
  const [adminSelectedStudent, setAdminSelectedStudent] = useState('');
  const [selectedSubject, setSelectedSubject] = useState('');
  const [selectedUnit, setSelectedUnit] = useState('전체');
  const [selectedSubunit, setSelectedSubunit] = useState('전체');
  const [selectedNodeId, setSelectedNodeId] = useState('n10');

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const base = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '') + '/';
        const res = await fetch(`${base}mathGrowthMap.json?t=${Date.now()}`);
        if (!res.ok) return;
        const json = await res.json();
        if (!cancelled && json && json.students) {
          setMapData(json);
        }
      } catch {
        // Ignore network errors and use live fallback map
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  const studentNames = useMemo(() => {
    if (!mapData || !mapData.students) return [];
    return Object.keys(mapData.students);
  }, [mapData]);

  const activeStudentName = useMemo(() => {
    if (!isAdmin && currentUser) {
      const trimmed = String(currentUser).trim();
      if (mapData?.students?.[trimmed]) return trimmed;
      const norm = trimmed.replace(/이$/, '');
      const matched = studentNames.find(
        (name) => name === trimmed || name === norm || trimmed.includes(name) || name.includes(norm)
      );
      return matched || trimmed;
    }
    if (adminSelectedStudent && mapData?.students?.[adminSelectedStudent]) {
      return adminSelectedStudent;
    }
    if (studentNames.includes('강백')) return '강백';
    return studentNames[0] || currentUser || '';
  }, [isAdmin, currentUser, mapData, studentNames, adminSelectedStudent]);

  const rawStudentEntry = useMemo(() => {
    return mapData?.students?.[activeStudentName] || null;
  }, [mapData, activeStudentName]);

  const subjectNames = useMemo(() => {
    if (!rawStudentEntry) return ['수학'];
    if (rawStudentEntry.subjects && typeof rawStudentEntry.subjects === 'object') {
      const keys = Object.keys(rawStudentEntry.subjects);
      if (keys.length > 0) return keys;
    }
    return [rawStudentEntry.subject || '수학'];
  }, [rawStudentEntry]);

  useEffect(() => {
    if (!rawStudentEntry) {
      setSelectedSubject('수학');
      return;
    }
    const def = rawStudentEntry.defaultSubject;
    if (def && subjectNames.includes(def)) {
      setSelectedSubject(def);
    } else {
      setSelectedSubject(subjectNames[0] || '수학');
    }
  }, [activeStudentName, rawStudentEntry, subjectNames]);

  const activeSubjectName = useMemo(() => {
    if (selectedSubject && subjectNames.includes(selectedSubject)) {
      return selectedSubject;
    }
    return subjectNames[0] || '수학';
  }, [selectedSubject, subjectNames]);

  const activeSubjectEntry = useMemo(() => {
    if (rawStudentEntry?.subjects?.[activeSubjectName]) {
      return rawStudentEntry.subjects[activeSubjectName];
    }
    return rawStudentEntry || null;
  }, [rawStudentEntry, activeSubjectName]);

  const unitEntries = useMemo(() => {
    if (activeSubjectEntry?.units && typeof activeSubjectEntry.units === 'object') {
      return Object.entries(activeSubjectEntry.units);
    }
    return [];
  }, [activeSubjectEntry]);

  useEffect(() => {
    setSelectedSubunit('전체');
    if (unitEntries.length === 0) {
      setSelectedUnit('전체');
      return;
    }
    const defUnit = activeSubjectEntry?.defaultUnit;
    if (defUnit && (defUnit === '전체' || activeSubjectEntry.units[defUnit])) {
      setSelectedUnit(defUnit);
    } else {
      setSelectedUnit('전체');
    }
  }, [activeStudentName, activeSubjectName, activeSubjectEntry, unitEntries.length]);

  const activeUnitName = useMemo(() => {
    if (selectedUnit === '전체') return '전체';
    if (activeSubjectEntry?.units?.[selectedUnit]) return selectedUnit;
    return '전체';
  }, [selectedUnit, activeSubjectEntry]);

  const activeSubunitName = useMemo(() => {
    if (activeUnitName === '전체' || selectedSubunit === '전체') return '전체';
    if (activeSubjectEntry?.units?.[activeUnitName]?.subunits?.[selectedSubunit]) {
      return selectedSubunit;
    }
    return '전체';
  }, [activeUnitName, selectedSubunit, activeSubjectEntry]);

  const subunitChipItems = useMemo(() => {
    if (!activeSubjectEntry?.units) return [];
    if (activeUnitName !== '전체') {
      const subs = activeSubjectEntry.units[activeUnitName]?.subunits;
      if (!subs || typeof subs !== 'object') return [];
      return Object.entries(subs).map(([subName, subData]) => ({
        parentUnit: activeUnitName,
        subName,
        data: subData,
      }));
    }
    const all = [];
    Object.entries(activeSubjectEntry.units).forEach(([uName, uData]) => {
      if (uData?.subunits && typeof uData.subunits === 'object') {
        Object.entries(uData.subunits).forEach(([subName, subData]) => {
          all.push({ parentUnit: uName, subName, data: subData });
        });
      }
    });
    return all;
  }, [activeSubjectEntry, activeUnitName]);

  const studentMap = useMemo(() => {
    if (activeSubjectEntry?.units && Object.keys(activeSubjectEntry.units).length > 0) {
      if (activeUnitName !== '전체' && activeSubjectEntry.units[activeUnitName]) {
        const u = activeSubjectEntry.units[activeUnitName];
        if (activeSubunitName !== '전체' && u.subunits?.[activeSubunitName]) {
          const su = u.subunits[activeSubunitName];
          return {
            ...su,
            studentName: activeStudentName,
            subject: activeSubjectName,
            unitName: `${activeUnitName} › ${activeSubunitName}`,
            unlockedTier: su.unlockedTier || Math.max(1, su.tier || 0),
          };
        }
        return {
          ...u,
          studentName: activeStudentName,
          subject: activeSubjectName,
          unitName: activeUnitName,
          unlockedTier: u.unlockedTier || Math.max(1, u.tier || 0),
        };
      }
      return aggregateUnitsOverview(activeSubjectEntry.units, activeStudentName, activeSubjectName);
    }
    if (activeSubjectEntry?.nodes) {
      return {
        ...activeSubjectEntry,
        studentName: activeStudentName,
        subject: activeSubjectName,
        unitName: '전체',
        unlockedTier: activeSubjectEntry.unlockedTier || 1,
      };
    }
    return buildFallbackMap(activeStudentName, stats);
  }, [activeSubjectEntry, activeUnitName, activeSubunitName, activeStudentName, activeSubjectName, stats]);

  useEffect(() => {
    if (studentMap?.focus) {
      setSelectedNodeId(studentMap.focus);
    }
  }, [activeStudentName, activeSubjectName, activeUnitName, activeSubunitName, studentMap?.focus]);

  const unlockedTier = studentMap.unlockedTier || 1;
  const displayNodes = useMemo(() => getSkinnedNodes(activeSubjectName), [activeSubjectName]);
  const displayNodeById = useMemo(
    () => Object.fromEntries(displayNodes.map((n) => [n.id, n])),
    [displayNodes]
  );
  const selectedNodeMeta = displayNodeById[selectedNodeId] || displayNodeById.n10 || NODE_BY_ID.n10;
  const selectedNodeState = studentMap.nodes?.[selectedNodeId] || { pct: 0, status: 'locked', note: '' };
  const selectedNodeNote = selectedNodeState.status === 'locked'
    ? getLockGuide(selectedNodeMeta.tier, displayNodeById)
    : (selectedNodeState.note || studentMap.summary);
  const statusChip = STATUS_META[selectedNodeState.status] || STATUS_META.locked;

  return (
    <div
      style={{
        background: 'linear-gradient(180deg, #1E2028 0%, #171923 100%)',
        border: '1px solid rgba(255, 215, 0, 0.24)',
        borderRadius: '14px',
        padding: '12px 12px 10px',
        marginBottom: '10px',
        boxShadow: '0 6px 20px rgba(0, 0, 0, 0.32)',
      }}
    >
      <style>{`
        @keyframes mgmFlow {
          to { stroke-dashoffset: -16; }
        }
        @keyframes mgmPulse {
          0%, 100% { opacity: 0.85; }
          50% { opacity: 0.25; }
        }
        .mgm-edge-flow {
          stroke-dasharray: 5 3;
          animation: mgmFlow 1.25s linear infinite;
        }
        .mgm-pulse-ring {
          animation: mgmPulse 2s ease-in-out infinite;
        }
      `}</style>

      {/* 헤더 */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '7px', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <span style={{ fontSize: '14px', fontWeight: 700, color: '#FFD700', letterSpacing: '-0.2px' }}>
            🧭 수학 역량 성장 맵
          </span>
          <span
            style={{
              fontSize: '10.5px',
              fontWeight: 700,
              color: '#FFD700',
              background: 'rgba(255, 215, 0, 0.12)',
              border: '1px solid rgba(255, 215, 0, 0.30)',
              borderRadius: '999px',
              padding: '2px 8px',
            }}
          >
            {studentMap.stageBadge}
          </span>
        </div>

        {/* 범례 */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '10px', color: '#9CA3AF' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
            <span style={{ width: '7px', height: '7px', borderRadius: '50%', background: '#4CAF50', display: 'inline-block' }} />
            통과
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
            <span style={{ width: '7px', height: '7px', borderRadius: '50%', background: '#FFD700', display: 'inline-block' }} />
            현재
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
            <span style={{ width: '7px', height: '7px', borderRadius: '50%', background: '#475569', display: 'inline-block' }} />
            잠김
          </span>
        </div>
      </div>

      {/* 관리자(선생님) 전용 학생 선택 바 */}
      {isAdmin && studentNames.length > 1 && (
        <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', marginBottom: '6px' }}>
          {studentNames.map((name) => {
            const active = name === activeStudentName;
            return (
              <button
                key={name}
                type="button"
                onClick={() => setAdminSelectedStudent(name)}
                style={{
                  fontSize: '11px',
                  fontWeight: active ? 700 : 500,
                  padding: '3px 9px',
                  borderRadius: '999px',
                  border: active ? '1px solid rgba(255, 215, 0, 0.55)' : '1px solid #33384A',
                  background: active ? 'rgba(255, 215, 0, 0.16)' : '#141620',
                  color: active ? '#FFD700' : '#9CA3AF',
                  cursor: 'pointer',
                }}
              >
                {name}
              </button>
            );
          })}
        </div>
      )}

      {/* 과목 선택 / 표시 바 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap', marginBottom: unitEntries.length > 0 ? '6px' : '8px' }}>
        <span style={{ fontSize: '10.5px', color: '#8E96AA', marginRight: '2px', fontWeight: 600 }}>
          과목
        </span>
        {subjectNames.map((subj) => {
          const active = subj === activeSubjectName;
          const clickable = subjectNames.length > 1;
          return (
            <button
              key={subj}
              type="button"
              onClick={() => clickable && setSelectedSubject(subj)}
              style={{
                fontSize: '11px',
                fontWeight: active ? 700 : 500,
                padding: '2.5px 9px',
                borderRadius: '7px',
                border: active
                  ? '1px solid rgba(96, 165, 250, 0.55)'
                  : '1px solid rgba(148, 163, 184, 0.22)',
                background: active
                  ? 'rgba(59, 130, 246, 0.18)'
                  : 'rgba(20, 22, 32, 0.85)',
                color: active ? '#93C5FD' : '#94A3B8',
                cursor: clickable ? 'pointer' : 'default',
              }}
            >
              {subj}
            </button>
          );
        })}
      </div>

      {/* 대단원 선택 바 (단원별 단계 해금 상태 표시) */}
      {unitEntries.length > 0 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '5px',
            flexWrap: 'wrap',
            marginBottom: subunitChipItems.length > 0 ? '6px' : '8px',
          }}
        >
          <span style={{ fontSize: '10.5px', color: '#8E96AA', marginRight: '2px', fontWeight: 600 }}>
            대단원
          </span>
          <button
            type="button"
            onClick={() => {
              setSelectedUnit('전체');
              setSelectedSubunit('전체');
            }}
            style={{
              fontSize: '10.5px',
              fontWeight: activeUnitName === '전체' ? 700 : 500,
              padding: '2.5px 8px',
              borderRadius: '7px',
              border: activeUnitName === '전체'
                ? '1px solid rgba(255, 215, 0, 0.55)'
                : '1px solid rgba(148, 163, 184, 0.20)',
              background: activeUnitName === '전체'
                ? 'rgba(255, 215, 0, 0.14)'
                : 'rgba(18, 20, 28, 0.85)',
              color: activeUnitName === '전체' ? '#FFD700' : '#94A3B8',
              cursor: 'pointer',
            }}
          >
            전체
          </button>
          {unitEntries.map(([unitName, uData]) => {
            const active = activeUnitName === unitName;
            const tier = uData?.tier || 0;
            const tierLabel = uData?.tierLabel || (tier > 0 ? `${tier}단계` : '대기');
            const st = getUnitTierChipStyle(tier, active);
            return (
              <button
                key={unitName}
                type="button"
                onClick={() => {
                  setSelectedUnit(unitName);
                  setSelectedSubunit('전체');
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  fontSize: '10.5px',
                  fontWeight: active ? 700 : 500,
                  padding: '2.5px 8px',
                  borderRadius: '7px',
                  border: st.border,
                  background: st.background,
                  color: st.color,
                  cursor: 'pointer',
                }}
              >
                <span>{unitName}</span>
                <span style={{ fontSize: '9.5px', fontWeight: 700, color: st.badgeColor, opacity: 0.92 }}>
                  · {tierLabel}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* 세부 단원(소단원) 선택 바 */}
      {subunitChipItems.length > 0 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
            flexWrap: 'wrap',
            marginBottom: '8px',
            padding: '5px 7px',
            borderRadius: '8px',
            background: 'rgba(12, 14, 22, 0.65)',
            border: '1px solid rgba(148, 163, 184, 0.12)',
          }}
        >
          <span style={{ fontSize: '10px', color: '#7C859B', marginRight: '2px', fontWeight: 600 }}>
            세부
          </span>
          {activeUnitName !== '전체' && (
            <button
              type="button"
              onClick={() => setSelectedSubunit('전체')}
              style={{
                fontSize: '10px',
                fontWeight: activeSubunitName === '전체' ? 700 : 500,
                padding: '2px 7px',
                borderRadius: '6px',
                border: activeSubunitName === '전체'
                  ? '1px solid rgba(255, 215, 0, 0.5)'
                  : '1px solid rgba(148, 163, 184, 0.18)',
                background: activeSubunitName === '전체'
                  ? 'rgba(255, 215, 0, 0.14)'
                  : 'rgba(20, 23, 34, 0.9)',
                color: activeSubunitName === '전체' ? '#FFD700' : '#94A3B8',
                cursor: 'pointer',
              }}
            >
              {activeUnitName} 전체
            </button>
          )}
          {subunitChipItems.map(({ parentUnit, subName, data }) => {
            const active = activeUnitName === parentUnit && activeSubunitName === subName;
            const tier = data?.tier || 0;
            const tierLabel = data?.tierLabel || (tier > 0 ? `${tier}단계` : '대기');
            const st = getUnitTierChipStyle(tier, active);
            return (
              <button
                key={`${parentUnit}::${subName}`}
                type="button"
                title={`${parentUnit} › ${subName}`}
                onClick={() => {
                  setSelectedUnit(parentUnit);
                  setSelectedSubunit(subName);
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '3px',
                  fontSize: '10px',
                  fontWeight: active ? 700 : 500,
                  padding: '2px 7px',
                  borderRadius: '6px',
                  border: st.border,
                  background: st.background,
                  color: st.color,
                  cursor: 'pointer',
                }}
              >
                <span>{subName}</span>
                {tier > 0 && (
                  <span style={{ fontSize: '9px', fontWeight: 700, color: st.badgeColor }}>
                    · {tierLabel}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* 가로형 위상 SVG 캔버스 (1~4단계 순차 해금 헤더 + 충분한 라벨 여백) */}
      <div
        style={{
          background: 'radial-gradient(ellipse at 48% 52%, rgba(255, 215, 0, 0.05) 0%, rgba(15, 18, 28, 0.72) 72%)',
          border: '1px solid rgba(255, 255, 255, 0.07)',
          borderRadius: '10px',
          padding: '6px 4px 4px',
        }}
      >
        <svg
          viewBox="0 0 360 212"
          style={{ width: '100%', height: 'auto', display: 'block', userSelect: 'none' }}
          role="img"
          aria-label={`${activeSubjectName} ${activeUnitName} 수학 역량 성장 맵`}
        >
          <defs>
            <filter id="mgmGoldGlow" x="-40%" y="-40%" width="180%" height="180%">
              <feGaussianBlur stdDeviation="2.6" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <filter id="mgmGreenGlow" x="-40%" y="-40%" width="180%" height="180%">
              <feGaussianBlur stdDeviation="2.0" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <marker id="mgmArrow" viewBox="0 0 10 10" refX="7.5" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill="#FFD700" />
            </marker>
          </defs>

          {/* 최상단 1~4단계 순차 해금 헤더 */}
          {TIER_COLUMNS.map((col) => {
            const isOpen = col.tier <= unlockedTier;
            const isCurrent = col.tier === unlockedTier;
            return (
              <text
                key={col.tier}
                x={col.x}
                y="13"
                textAnchor="middle"
                fontSize="7.4"
                fontWeight={isCurrent ? '700' : '600'}
                fill={isCurrent ? '#FFD700' : isOpen ? '#81C784' : 'rgba(148, 163, 184, 0.48)'}
              >
                {isOpen ? col.label : `🔒 ${col.label}`}
              </text>
            );
          })}
          <line x1="8" y1="21" x2="352" y2="21" stroke="rgba(255,255,255,0.06)" />

          {/* 단계 구분 세로선 */}
          <line x1="101" y1="21" x2="101" y2="192" stroke="rgba(255,255,255,0.05)" strokeDasharray="2 3" />
          <line x1="191" y1="21" x2="191" y2="192" stroke="rgba(255,255,255,0.05)" strokeDasharray="2 3" />
          <line x1="266" y1="21" x2="266" y2="192" stroke="rgba(255,255,255,0.05)" strokeDasharray="2 3" />

          {/* 기본 연결선 */}
          {BASE_EDGES.map(([u, v]) => {
            const nu = NODE_BY_ID[u];
            const nv = NODE_BY_ID[v];
            const su = studentMap.nodes?.[u]?.status;
            const sv = studentMap.nodes?.[v]?.status;
            const bothDone = su === 'done' && sv === 'done';
            return (
              <line
                key={`${u}-${v}`}
                x1={nu.x}
                y1={nu.y}
                x2={nv.x}
                y2={nv.y}
                stroke={bothDone ? 'rgba(76, 175, 80, 0.42)' : 'rgba(148, 163, 184, 0.17)'}
                strokeWidth={bothDone ? 1.5 : 1.0}
              />
            );
          })}

          {/* 현재 성장 방향 흐르는 금색 화살표 */}
          {(studentMap.activeEdges || []).map(([u, v], idx) => {
            const nu = NODE_BY_ID[u];
            const nv = NODE_BY_ID[v];
            if (!nu || !nv) return null;
            const dx = nv.x - nu.x;
            const dy = nv.y - nu.y;
            const dist = Math.hypot(dx, dy) || 1;
            const startPad = nu.r + 2;
            const endPad = nv.r + 4;
            const x1 = nu.x + (dx / dist) * startPad;
            const y1 = nu.y + (dy / dist) * startPad;
            const x2 = nv.x - (dx / dist) * endPad;
            const y2 = nv.y - (dy / dist) * endPad;
            return (
              <line
                key={`act-${u}-${v}-${idx}`}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke="#FFD700"
                strokeWidth="2.1"
                strokeLinecap="round"
                markerEnd="url(#mgmArrow)"
                className="mgm-edge-flow"
                filter="url(#mgmGoldGlow)"
              />
            );
          })}

          {/* 노드들 */}
          {displayNodes.map((n) => {
            const stObj = studentMap.nodes?.[n.id] || { pct: 0, status: 'locked' };
            const vis = getNodeVisual(stObj.status);
            const isSelected = n.id === selectedNodeId;
            const isActive = stObj.status === 'active';
            const isDone = stObj.status === 'done';
            const isLocked = stObj.status === 'locked';
            const isLockedDiamond = n.diamond && isLocked;

            const labelY = n.y < 80 ? n.y - n.r - 6 : n.y + n.r + 10.5;
            const filterAttr = isActive ? 'url(#mgmGoldGlow)' : isDone ? 'url(#mgmGreenGlow)' : undefined;

            return (
              <g
                key={n.id}
                onClick={() => setSelectedNodeId(n.id)}
                style={{ cursor: 'pointer' }}
              >
                {isSelected && (
                  <circle
                    cx={n.x}
                    cy={n.y}
                    r={n.r + 5}
                    fill="none"
                    stroke="rgba(255, 215, 0, 0.72)"
                    strokeWidth="1.2"
                    strokeDasharray="2.5 2"
                  />
                )}

                {isActive && (
                  <circle
                    cx={n.x}
                    cy={n.y}
                    r={n.r + 3.5}
                    fill="none"
                    stroke="#FFD700"
                    strokeWidth="1.3"
                    className="mgm-pulse-ring"
                  />
                )}

                {n.diamond ? (
                  <polygon
                    points={`${n.x},${n.y - n.r} ${n.x + n.r},${n.y} ${n.x},${n.y + n.r} ${n.x - n.r},${n.y}`}
                    fill={vis.fill}
                    stroke={vis.stroke}
                    strokeWidth={vis.sw}
                    filter={filterAttr}
                  />
                ) : (
                  <circle
                    cx={n.x}
                    cy={n.y}
                    r={n.r}
                    fill={vis.fill}
                    stroke={vis.stroke}
                    strokeWidth={vis.sw}
                    filter={filterAttr}
                  />
                )}

                <text
                  x={n.x}
                  y={n.y + 3}
                  textAnchor="middle"
                  fill={vis.text}
                  fontSize={isLockedDiamond ? '8.5' : '7.8'}
                  fontWeight="700"
                >
                  {isLockedDiamond ? '🔒' : stObj.pct > 0 ? `${stObj.pct}%` : '—'}
                </text>

                <text
                  x={n.x}
                  y={labelY}
                  textAnchor="middle"
                  fill={isSelected || isActive ? '#FFD700' : isDone ? '#D1FAE5' : '#94A3B8'}
                  fontSize="7.4"
                  fontWeight={isSelected || isActive ? '700' : '500'}
                >
                  {n.label}
                </text>
              </g>
            );
          })}

          {/* 하단 상·하 레인 안내 (노드와 완전 분리) */}
          <text x="180" y="205" fill="rgba(148,163,184,0.48)" fontSize="6.9" textAnchor="middle">
            상단: 표상 · 모델링 · 추론   |   하단: 연산 · 조건 검증 · 경우 분류
          </text>
        </svg>
      </div>

      {/* 하단 선택 노드 2줄 요약 바 */}
      <div
        style={{
          marginTop: '8px',
          background: '#141620',
          border: '1px solid #2A2D3D',
          borderRadius: '9px',
          padding: '8px 10px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '3px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0, flexWrap: 'wrap' }}>
            {activeSubunitName !== '전체' && (
              <span
                style={{
                  fontSize: '10px',
                  fontWeight: 700,
                  padding: '1px 6px',
                  borderRadius: '5px',
                  background: 'rgba(59, 130, 246, 0.16)',
                  color: '#93C5FD',
                  border: '1px solid rgba(96, 165, 250, 0.32)',
                }}
              >
                {activeUnitName} › {activeSubunitName}
              </span>
            )}
            <span style={{ fontSize: '12.5px', fontWeight: 700, color: '#F3F4F6' }}>
              {selectedNodeMeta.label}
            </span>
            <span style={{ fontSize: '10.5px', color: '#8E96AA' }}>
              {selectedNodeMeta.sub}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
            <span
              style={{
                fontSize: '10px',
                fontWeight: 700,
                padding: '1.5px 7px',
                borderRadius: '999px',
                background: statusChip.bg,
                color: statusChip.color,
                border: `1px solid ${statusChip.border}`,
              }}
            >
              {statusChip.label}
            </span>
            <span style={{ fontSize: '12px', fontWeight: 700, color: '#FFD700' }}>
              {selectedNodeState.pct > 0 ? `${selectedNodeState.pct}%` : '—'}
            </span>
          </div>
        </div>
        <div style={{ fontSize: '11.5px', color: '#B4BCCB', lineHeight: 1.4 }}>
          {selectedNodeNote}
        </div>
      </div>
    </div>
  );
}
