import React, { useState, useEffect } from 'react';
import { ExternalLink, Pencil, Plus, Trash2, X } from 'lucide-react';
import LumenCard from './LumenCard';
import ToolEmblem, { normalizeUrl } from './ToolEmblem';

export default function FlowsView({
  workflows,
  tools,
  onVisitTool,
  onOpenToolDetail,
  onSaveWorkflow,
  onDeleteWorkflow,
}) {
  const [activeId, setActiveId] = useState(() => {
    try {
      const saved = sessionStorage.getItem('lumen_flows_active');
      if (saved && workflows.some((w) => w.id === saved)) return saved;
    } catch {
      // ignore
    }
    return workflows[0]?.id || '';
  });
  useEffect(() => {
    try {
      if (activeId) sessionStorage.setItem('lumen_flows_active', activeId);
    } catch {
      // ignore
    }
  }, [activeId]);
  const [editingFlow, setEditingFlow] = useState(null);

  const activeFlow = workflows.find((w) => w.id === activeId) || workflows[0];

  const openNewFlow = () => {
    const first = tools[0];
    const second = tools[1] || tools[0];
    setEditingFlow({
      id: `wf-${Date.now()}`,
      name: '',
      description: '',
      nodes: [first, second].filter(Boolean).map((t, i) => ({
        toolId: t.id,
        step: `0${i + 1}`,
        title: t.name,
        subtitle: t.cat,
        color: t.color || '#E04F33',
      })),
    });
  };

  const addFlowStep = () => {
    const fallback = tools[editingFlow.nodes.length % Math.max(1, tools.length)];
    if (!fallback) return;
    setEditingFlow((prev) => ({
      ...prev,
      nodes: [
        ...prev.nodes,
        {
          toolId: fallback.id,
          step: String(prev.nodes.length + 1).padStart(2, '0'),
          title: fallback.name,
          subtitle: fallback.cat,
          color: fallback.color || '#6366F1',
        },
      ],
    }));
  };

  const updateStepTool = (idx, toolId) => {
    const t = tools.find((item) => item.id === toolId);
    if (!t) return;
    setEditingFlow((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n, i) =>
        i === idx
          ? { ...n, toolId: t.id, title: t.name, color: t.color || n.color }
          : n
      ),
    }));
  };

  const updateStepSubtitle = (idx, subtitle) => {
    setEditingFlow((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n, i) => (i === idx ? { ...n, subtitle } : n)),
    }));
  };

  const removeStep = (idx) => {
    setEditingFlow((prev) => ({
      ...prev,
      nodes: prev.nodes
        .filter((_, i) => i !== idx)
        .map((n, i) => ({ ...n, step: String(i + 1).padStart(2, '0') })),
    }));
  };

  const handleSave = (e) => {
    e.preventDefault();
    if (!editingFlow.name.trim() || editingFlow.nodes.length === 0) return;
    const saved = {
      ...editingFlow,
      badge: `${editingFlow.nodes.length} 节点`,
    };
    onSaveWorkflow(saved);
    setActiveId(saved.id);
    setEditingFlow(null);
  };

  if (!activeFlow) return null;

  const isFlagshipFive =
    activeFlow.id === 'wf-publish' && activeFlow.nodes.length >= 5;

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-xs font-mono-code" style={{ color: 'var(--accent)' }}>
            LIVING PIPELINES
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight mt-1">
            动态串联工作流 · 光点脉冲图谱
          </h1>
          <p className="text-xs sm:text-sm mt-1" style={{ color: 'var(--muted)' }}>
            {activeFlow.description}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {workflows.map((wf) => (
            <button
              key={wf.id}
              onClick={() => setActiveId(wf.id)}
              className="px-4 py-2 rounded-full font-medium transition cursor-pointer"
              style={
                wf.id === activeFlow.id
                  ? { background: 'var(--fg)', color: 'var(--bg)' }
                  : { background: 'var(--surface)', border: '1px solid var(--border)' }
              }
            >
              {wf.name}
            </button>
          ))}

          <button
            onClick={() => setEditingFlow(JSON.parse(JSON.stringify(activeFlow)))}
            title="编辑当前工作流"
            className="p-2 rounded-full cursor-pointer"
            style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>

          {workflows.length > 1 && (
            <button
              onClick={() => onDeleteWorkflow(activeFlow.id)}
              title="删除当前工作流"
              className="p-2 rounded-full hover:text-red-500 cursor-pointer"
              style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            onClick={openNewFlow}
            className="px-4 py-2 rounded-full font-semibold text-white inline-flex items-center gap-1 cursor-pointer"
            style={{ background: 'var(--accent)' }}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>新建工作流</span>
          </button>
        </div>
      </div>

      {/* Animated SVG Light-Particle Pipeline Canvas */}
      <LumenCard className="rounded-3xl p-6 overflow-x-auto" lift={false}>
        <div className="min-w-[700px]">
          {isFlagshipFive ? (
            <svg viewBox="0 0 860 280" className="w-full h-auto">
              <defs>
                <linearGradient id="pipeGradMain" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#10B981" />
                  <stop offset="50%" stopColor="#8B5CF6" />
                  <stop offset="100%" stopColor="#F97316" />
                </linearGradient>
              </defs>

              <path
                id="flowPathA"
                d="M 155 85 C 245 85, 255 140, 345 140"
                fill="none"
                stroke="url(#pipeGradMain)"
                strokeWidth="2.5"
                strokeOpacity="0.45"
              />
              <path
                id="flowPathB"
                d="M 155 200 C 245 200, 255 140, 345 140"
                fill="none"
                stroke="#6366F1"
                strokeWidth="2.5"
                strokeOpacity="0.45"
              />
              <path
                id="flowPathC"
                d="M 495 140 C 570 140, 585 90, 665 90"
                fill="none"
                stroke="#EC4899"
                strokeWidth="2.5"
                strokeOpacity="0.45"
              />
              <path
                id="flowPathD"
                d="M 495 140 C 570 140, 585 195, 665 195"
                fill="none"
                stroke="#F97316"
                strokeWidth="2.5"
                strokeOpacity="0.55"
              />

              <circle r="5" fill="#10B981">
                <animateMotion dur="3.2s" repeatCount="indefinite">
                  <mpath href="#flowPathA" />
                </animateMotion>
              </circle>
              <circle r="5" fill="#6366F1">
                <animateMotion dur="2.8s" repeatCount="indefinite">
                  <mpath href="#flowPathB" />
                </animateMotion>
              </circle>
              <circle r="5" fill="#EC4899">
                <animateMotion dur="2.6s" repeatCount="indefinite">
                  <mpath href="#flowPathC" />
                </animateMotion>
              </circle>
              <circle r="5" fill="#F97316">
                <animateMotion dur="3s" repeatCount="indefinite">
                  <mpath href="#flowPathD" />
                </animateMotion>
              </circle>

              {[
                { node: activeFlow.nodes[0], x: 20, y: 55, w: 145, h: 62 },
                { node: activeFlow.nodes[1], x: 20, y: 170, w: 145, h: 62 },
                { node: activeFlow.nodes[2], x: 340, y: 105, w: 160, h: 70 },
                { node: activeFlow.nodes[3], x: 660, y: 60, w: 175, h: 62 },
                { node: activeFlow.nodes[4], x: 660, y: 165, w: 175, h: 62 },
              ].map(({ node, x, y, w, h }, idx) => (
                <g
                  key={idx}
                  onClick={() => onOpenToolDetail(node.toolId)}
                  style={{ cursor: 'pointer' }}
                >
                  <rect
                    x={x}
                    y={y}
                    width={w}
                    height={h}
                    rx="18"
                    fill="var(--surface-solid)"
                    stroke={node.color}
                    strokeWidth="2"
                  />
                  <text
                    x={x + w / 2}
                    y={y + h / 2 - 4}
                    textAnchor="middle"
                    fontSize="13"
                    fontWeight="700"
                    fill="var(--fg)"
                  >
                    {node.step} · {node.title}
                  </text>
                  <text
                    x={x + w / 2}
                    y={y + h / 2 + 15}
                    textAnchor="middle"
                    fontSize="11"
                    fill="var(--muted)"
                  >
                    {node.subtitle}
                  </text>
                </g>
              ))}
            </svg>
          ) : (
            <svg viewBox="0 0 860 190" className="w-full h-auto">
              {activeFlow.nodes.map((node, idx) => {
                const count = activeFlow.nodes.length;
                const spacing = 820 / count;
                const x = 20 + idx * spacing;
                const w = Math.min(175, spacing - 28);
                const nextX = 20 + (idx + 1) * spacing;
                const pathId = `seqPath-${activeFlow.id}-${idx}`;

                return (
                  <g key={idx}>
                    {idx < count - 1 && (
                      <>
                        <path
                          id={pathId}
                          d={`M ${x + w} 95 C ${x + w + 25} 95, ${nextX - 25} 95, ${nextX} 95`}
                          fill="none"
                          stroke={node.color}
                          strokeWidth="2.5"
                          strokeOpacity="0.45"
                        />
                        <circle r="4.5" fill={node.color}>
                          <animateMotion dur="2.4s" repeatCount="indefinite">
                            <mpath href={`#${pathId}`} />
                          </animateMotion>
                        </circle>
                      </>
                    )}
                    <g
                      onClick={() => onOpenToolDetail(node.toolId)}
                      style={{ cursor: 'pointer' }}
                    >
                      <rect
                        x={x}
                        y="60"
                        width={w}
                        height="70"
                        rx="18"
                        fill="var(--surface-solid)"
                        stroke={node.color}
                        strokeWidth="2"
                      />
                      <text
                        x={x + w / 2}
                        y="91"
                        textAnchor="middle"
                        fontSize="13"
                        fontWeight="700"
                        fill="var(--fg)"
                      >
                        {node.step} · {node.title}
                      </text>
                      <text
                        x={x + w / 2}
                        y="111"
                        textAnchor="middle"
                        fontSize="11"
                        fill="var(--muted)"
                      >
                        {node.subtitle}
                      </text>
                    </g>
                  </g>
                );
              })}
            </svg>
          )}
        </div>
      </LumenCard>

      {/* Connected Tool Cards Breakdown */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {activeFlow.nodes.map((node, idx) => {
          const tool = tools.find((t) => t.id === node.toolId);
          return (
            <LumenCard
              key={idx}
              onClick={() => tool && onOpenToolDetail(tool.id)}
              className="cursor-pointer rounded-3xl p-5 flex flex-col justify-between gap-3"
            >
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs font-mono-code">
                  <span style={{ color: node.color, fontWeight: 700 }}>STEP {node.step}</span>
                  <span style={{ color: 'var(--muted)' }}>{node.subtitle}</span>
                </div>
                <div className="flex items-center gap-2.5">
                  {tool && <ToolEmblem tool={tool} size="sm" />}
                  <div className="text-sm font-bold">{node.title}</div>
                </div>
                {tool && (
                  <p
                    className="text-xs leading-relaxed line-clamp-2"
                    style={{ color: 'var(--muted)' }}
                  >
                    {tool.verdict}
                  </p>
                )}
              </div>

              {tool && (
                <div
                  className="pt-2.5 flex items-center justify-between text-xs"
                  style={{ borderTop: '1px solid var(--border)' }}
                >
                  <span className="font-mono-code truncate" style={{ color: 'var(--muted)' }}>
                    {tool.domain}
                  </span>
                  <a
                    href={normalizeUrl(tool.url || tool.domain)}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => {
                      e.stopPropagation();
                      onVisitTool(tool.id);
                    }}
                    className="inline-flex items-center gap-1 font-semibold"
                    style={{ color: 'var(--accent)' }}
                  >
                    <span>打开</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              )}
            </LumenCard>
          );
        })}
      </div>

      {/* Create / Edit Workflow Modal */}
      {editingFlow && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-sm overflow-y-auto"
          onClick={() => setEditingFlow(null)}
        >
          <form
            onSubmit={handleSave}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-3xl p-6 space-y-4 shadow-2xl text-xs my-auto"
            style={{
              background: 'var(--surface-solid)',
              color: 'var(--fg)',
              border: '1px solid var(--border-strong)',
            }}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">⚡ 编排自定义工具工作流</h3>
              <button
                type="button"
                onClick={() => setEditingFlow(null)}
                className="p-1.5 rounded-full cursor-pointer"
                style={{ background: 'var(--surface-subtle)' }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block mb-1 font-medium">工作流名称 *</label>
                <input
                  required
                  value={editingFlow.name}
                  onChange={(e) => setEditingFlow({ ...editingFlow, name: e.target.value })}
                  placeholder="例如：每日 AI 辅助调研与笔记流"
                  className="w-full px-3.5 py-2 rounded-xl focus:outline-none"
                  style={{
                    background: 'var(--surface-subtle)',
                    border: '1px solid var(--border-strong)',
                  }}
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">场景描述</label>
                <input
                  value={editingFlow.description}
                  onChange={(e) =>
                    setEditingFlow({ ...editingFlow, description: e.target.value })
                  }
                  placeholder="说明这条工具流水线用于什么任务场景..."
                  className="w-full px-3.5 py-2 rounded-xl focus:outline-none"
                  style={{
                    background: 'var(--surface-subtle)',
                    border: '1px solid var(--border)',
                  }}
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-medium">串联步骤 ({editingFlow.nodes.length} 步)</span>
                  <button
                    type="button"
                    onClick={addFlowStep}
                    disabled={editingFlow.nodes.length >= 6}
                    className="px-2.5 py-1 rounded-full font-semibold cursor-pointer disabled:opacity-40"
                    style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                  >
                    + 添加步骤
                  </button>
                </div>

                {editingFlow.nodes.map((node, idx) => (
                  <div
                    key={idx}
                    className="p-2.5 rounded-2xl flex flex-wrap sm:flex-nowrap items-center gap-2"
                    style={{ background: 'var(--surface-subtle)' }}
                  >
                    <span className="font-mono-code font-bold w-6 text-center shrink-0">
                      {node.step}
                    </span>
                    <select
                      value={node.toolId}
                      onChange={(e) => updateStepTool(idx, e.target.value)}
                      className="flex-1 sm:flex-initial px-2.5 py-1.5 rounded-xl focus:outline-none min-w-[140px]"
                      style={{
                        background: 'var(--surface-solid)',
                        border: '1px solid var(--border)',
                        color: 'var(--fg)',
                      }}
                    >
                      {tools.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                    <input
                      value={node.subtitle}
                      onChange={(e) => updateStepSubtitle(idx, e.target.value)}
                      placeholder="这一步做什么..."
                      className="flex-1 min-w-0 px-2.5 py-1.5 rounded-xl focus:outline-none"
                      style={{
                        background: 'var(--surface-solid)',
                        border: '1px solid var(--border)',
                      }}
                    />
                    {editingFlow.nodes.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeStep(idx)}
                        className="p-1.5 rounded-lg hover:text-red-500 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <button
              type="submit"
              className="w-full py-2.5 rounded-full font-semibold text-white cursor-pointer"
              style={{ background: 'var(--accent)' }}
            >
              保存并生成光脉冲工作流
            </button>
          </form>
        </div>
      )}
    </section>
  );
}
