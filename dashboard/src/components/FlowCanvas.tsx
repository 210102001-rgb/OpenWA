import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Maximize, ZoomIn, ZoomOut } from 'lucide-react';
import { FLOW_NODE_ICONS } from './flowNodeIcons';
import {
  canConnect,
  connect,
  edgePath,
  inputPort,
  moveNode,
  NODE_HEIGHT,
  NODE_WIDTH,
  nodeSummary,
  outputHandles,
  outputPort,
  removeEdge,
  removeNode,
  type EditorGraph,
  type EditorNode,
} from '../utils/flowGraph';
import './FlowCanvas.css';

interface Viewport {
  x: number;
  y: number;
  scale: number;
}

type DragState =
  | { kind: 'pan'; startX: number; startY: number; origin: Viewport }
  | { kind: 'node'; nodeId: string; startX: number; startY: number; nodeX: number; nodeY: number; moved: boolean }
  | { kind: 'connect'; sourceId: string; handle: string; pointer: { x: number; y: number } };

interface FlowCanvasProps {
  graph: EditorGraph;
  onChange: (graph: EditorGraph) => void;
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string | null) => void;
  selectedEdgeId: string | null;
  onSelectEdge: (edgeId: string | null) => void;
  /** Node flagged by the last backend 400, drawn with an error outline. */
  highlightNodeId?: string | null;
  /** Read-only: pan/zoom/select still work; dragging, wiring, deleting do not. */
  disabled?: boolean;
}

const MIN_SCALE = 0.3;
const MAX_SCALE = 2;

const clampScale = (scale: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));

/**
 * Lightweight custom flow canvas: absolutely-positioned node cards over an SVG
 * edge layer, all inside a pan/zoom viewport. Pointer events unify mouse and
 * touch — drag a node to move it, drag from an output port to a node to wire
 * an edge, drag the background to pan, wheel or the buttons to zoom. No graph
 * library: the node count is capped at 100 by the backend, so plain DOM+SVG
 * stays smooth and the bundle gains nothing.
 */
export function FlowCanvas({
  graph,
  onChange,
  selectedNodeId,
  onSelectNode,
  selectedEdgeId,
  onSelectEdge,
  highlightNodeId = null,
  disabled = false,
}: FlowCanvasProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState<Viewport>({ x: 16, y: 16, scale: 1 });
  const [drag, setDrag] = useState<DragState | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const dragRef = useRef<DragState | null>(null);
  // Pointer handlers read the latest drag state through the ref (state updates
  // lag behind fast pointermove bursts); sync it after every render.
  useEffect(() => {
    dragRef.current = drag;
  }, [drag]);

  const toWorld = useCallback(
    (clientX: number, clientY: number) => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return {
        x: (clientX - rect.left - viewport.x) / viewport.scale,
        y: (clientY - rect.top - viewport.y) / viewport.scale,
      };
    },
    [viewport],
  );

  const zoomAt = useCallback((clientX: number, clientY: number, factor: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    setViewport(current => {
      const scale = clampScale(current.scale * factor);
      const px = clientX - rect.left;
      const py = clientY - rect.top;
      return {
        scale,
        x: px - ((px - current.x) / current.scale) * scale,
        y: py - ((py - current.y) / current.scale) * scale,
      };
    });
  }, []);

  // Wheel zoom needs a non-passive listener so the page behind the canvas does
  // not scroll while zooming.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      zoomAt(event.clientX, event.clientY, event.deltaY < 0 ? 1.1 : 1 / 1.1);
    };
    container.addEventListener('wheel', onWheel, { passive: false });
    return () => container.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  const fitView = useCallback(() => {
    const container = containerRef.current;
    if (!container || graph.nodes.length === 0 || container.clientWidth === 0 || container.clientHeight === 0) return;
    const minX = Math.min(...graph.nodes.map(node => node.x));
    const minY = Math.min(...graph.nodes.map(node => node.y));
    const maxX = Math.max(...graph.nodes.map(node => node.x + NODE_WIDTH));
    const maxY = Math.max(...graph.nodes.map(node => node.y + NODE_HEIGHT));
    const scale = clampScale(
      Math.min(
        container.clientWidth / Math.max(1, maxX - minX + 48),
        container.clientHeight / Math.max(1, maxY - minY + 48),
        1,
      ),
    );
    setViewport({ scale, x: 24 - minX * scale, y: 24 - minY * scale });
  }, [graph.nodes]);

  // Open framed on the whole graph: a saved flow can span far beyond the
  // visible canvas, and hunting for nodes by panning is a poor first run.
  const fittedRef = useRef(false);
  useEffect(() => {
    if (fittedRef.current) return;
    fittedRef.current = true;
    fitView();
  }, [fitView]);

  const nodeAtPoint = useCallback(
    (world: { x: number; y: number }, excludeId?: string): EditorNode | null => {
      // Later nodes render on top; hit-test in reverse paint order. The box is
      // padded so dropping near the input port still counts.
      for (let i = graph.nodes.length - 1; i >= 0; i -= 1) {
        const node = graph.nodes[i];
        if (node.id === excludeId) continue;
        if (
          world.x >= node.x - 14 &&
          world.x <= node.x + NODE_WIDTH + 6 &&
          world.y >= node.y - 6 &&
          world.y <= node.y + NODE_HEIGHT + 6
        )
          return node;
      }
      return null;
    },
    [graph.nodes],
  );

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    const target = event.target as HTMLElement;
    try {
      containerRef.current?.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is a nicety (keeps move/up flowing outside the canvas);
      // environments without an active pointer for the id must not break the drag.
    }

    const portSource = target.closest<HTMLElement>('[data-port-source]')?.dataset.portSource;
    const portHandle = target.closest<HTMLElement>('[data-port-source]')?.dataset.portHandle;
    if (!disabled && portSource && portHandle) {
      onSelectNode(portSource);
      onSelectEdge(null);
      setDrag({
        kind: 'connect',
        sourceId: portSource,
        handle: portHandle,
        pointer: toWorld(event.clientX, event.clientY),
      });
      return;
    }

    const edgeId = target.closest<HTMLElement>('[data-edge-id]')?.dataset.edgeId;
    if (edgeId) {
      onSelectEdge(edgeId);
      onSelectNode(null);
      setDrag({ kind: 'pan', startX: event.clientX, startY: event.clientY, origin: viewport });
      return;
    }

    const nodeId = target.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId;
    if (nodeId) {
      onSelectNode(nodeId);
      onSelectEdge(null);
      const node = graph.nodes.find(entry => entry.id === nodeId);
      if (!disabled && node) {
        setDrag({
          kind: 'node',
          nodeId,
          startX: event.clientX,
          startY: event.clientY,
          nodeX: node.x,
          nodeY: node.y,
          moved: false,
        });
      } else {
        setDrag({ kind: 'pan', startX: event.clientX, startY: event.clientY, origin: viewport });
      }
      return;
    }

    onSelectNode(null);
    onSelectEdge(null);
    setDrag({ kind: 'pan', startX: event.clientX, startY: event.clientY, origin: viewport });
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = dragRef.current;
    if (!current) return;
    if (current.kind === 'pan') {
      setViewport({
        ...current.origin,
        x: current.origin.x + (event.clientX - current.startX),
        y: current.origin.y + (event.clientY - current.startY),
      });
    } else if (current.kind === 'node') {
      const dx = (event.clientX - current.startX) / viewport.scale;
      const dy = (event.clientY - current.startY) / viewport.scale;
      if (!current.moved && Math.abs(dx) + Math.abs(dy) < 2) return;
      setDrag({ ...current, moved: true });
      onChange(moveNode(graph, current.nodeId, Math.round(current.nodeX + dx), Math.round(current.nodeY + dy)));
    } else if (current.kind === 'connect') {
      const pointer = toWorld(event.clientX, event.clientY);
      setDrag({ ...current, pointer });
      const target = nodeAtPoint(pointer, current.sourceId);
      setDropTargetId(target && canConnect(graph, current.sourceId, current.handle, target.id).ok ? target.id : null);
    }
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = dragRef.current;
    setDrag(null);
    setDropTargetId(null);
    if (!current || current.kind !== 'connect') return;
    const target = nodeAtPoint(toWorld(event.clientX, event.clientY), current.sourceId);
    if (target && canConnect(graph, current.sourceId, current.handle, target.id).ok) {
      onChange(connect(graph, current.sourceId, current.handle, target.id));
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled || (event.key !== 'Delete' && event.key !== 'Backspace')) return;
    if (selectedEdgeId) {
      onChange(removeEdge(graph, selectedEdgeId));
      onSelectEdge(null);
      event.preventDefault();
    } else if (selectedNodeId) {
      const next = removeNode(graph, selectedNodeId);
      if (next !== graph) {
        onChange(next);
        onSelectNode(null);
      }
      event.preventDefault();
    }
  };

  const zoomBy = (factor: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, factor);
  };

  const byId = new Map(graph.nodes.map(node => [node.id, node]));
  const connectSource = drag?.kind === 'connect' ? byId.get(drag.sourceId) : undefined;

  return (
    <div
      ref={containerRef}
      className={`flow-canvas ${drag?.kind === 'pan' ? 'panning' : ''} ${drag?.kind === 'connect' ? 'connecting' : ''}`}
      tabIndex={0}
      role="application"
      aria-label={t('flow.editor.canvasLabel')}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => {
        setDrag(null);
        setDropTargetId(null);
      }}
      onKeyDown={handleKeyDown}
      style={{
        backgroundSize: `${24 * viewport.scale}px ${24 * viewport.scale}px`,
        backgroundPosition: `${viewport.x}px ${viewport.y}px`,
      }}
    >
      <div
        className="fc-world"
        style={{ transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.scale})` }}
      >
        <svg className="fc-edges" aria-hidden="true">
          {graph.edges.map(edge => {
            const source = byId.get(edge.source);
            const target = byId.get(edge.target);
            if (!source || !target) return null;
            const path = edgePath(outputPort(source, edge.sourceHandle), inputPort(target));
            const selected = edge.id === selectedEdgeId;
            return (
              <g key={edge.id}>
                <path d={path} className="fc-edge-hit" data-edge-id={edge.id} />
                <path d={path} className={`fc-edge ${selected ? 'selected' : ''}`} />
              </g>
            );
          })}
          {drag?.kind === 'connect' && connectSource && (
            <path d={edgePath(outputPort(connectSource, drag.handle), drag.pointer)} className="fc-edge fc-edge-temp" />
          )}
        </svg>

        {graph.nodes.map(node => {
          const Icon = FLOW_NODE_ICONS[node.type];
          const handles = outputHandles(node.type);
          const summary = nodeSummary(node);
          const classes = [
            'fc-node',
            `fc-node-${node.type}`,
            node.id === selectedNodeId ? 'selected' : '',
            node.id === highlightNodeId ? 'highlighted' : '',
            node.id === dropTargetId ? 'drop-target' : '',
          ]
            .filter(Boolean)
            .join(' ');
          return (
            <div
              key={node.id}
              className={classes}
              data-node-id={node.id}
              style={{ left: node.x, top: node.y, width: NODE_WIDTH, height: NODE_HEIGHT }}
              aria-label={`${t(`flow.nodeTypes.${node.type}`)} ${node.id}`}
            >
              {node.type !== 'start' && <span className="fc-port fc-port-in" aria-hidden="true" />}
              <div className="fc-node-head">
                <Icon size={15} />
                <span className="fc-node-type">{t(`flow.nodeTypes.${node.type}`)}</span>
                <span className="fc-node-id">{node.id}</span>
              </div>
              <div className="fc-node-body">
                {node.type === 'start' ? (
                  <span>{node.data.anyMessage === true ? t('flow.triggerAny') : t('flow.triggerFilters')}</span>
                ) : summary ? (
                  <span>{summary}</span>
                ) : (
                  <span className="fc-node-empty">{t('flow.editor.noSummary')}</span>
                )}
              </div>
              {handles.map(handle => {
                const port = outputPort(node, handle);
                const label =
                  node.type === 'condition'
                    ? t(handle === 'true' ? 'flow.editor.handleTrue' : 'flow.editor.handleFalse')
                    : node.type === 'wait_reply'
                      ? t(handle === 'timeout' ? 'flow.editor.handleTimeout' : 'flow.editor.handleReply')
                      : null;
                return (
                  <span
                    key={handle}
                    className="fc-port fc-port-out"
                    style={{ top: port.y - node.y }}
                    data-port-source={node.id}
                    data-port-handle={handle}
                    title={label ?? t('flow.editor.portHint')}
                    aria-hidden="true"
                  >
                    {label && <span className="fc-port-label">{label}</span>}
                  </span>
                );
              })}
            </div>
          );
        })}
      </div>

      <div className="fc-controls" onPointerDown={event => event.stopPropagation()}>
        <button type="button" className="btn-icon" onClick={() => zoomBy(1.2)} aria-label={t('flow.editor.zoomIn')}>
          <ZoomIn size={16} />
        </button>
        <button
          type="button"
          className="btn-icon"
          onClick={() => zoomBy(1 / 1.2)}
          aria-label={t('flow.editor.zoomOut')}
        >
          <ZoomOut size={16} />
        </button>
        <button type="button" className="btn-icon" onClick={fitView} aria-label={t('flow.editor.fitView')}>
          <Maximize size={16} />
        </button>
        <span className="fc-zoom-level">{Math.round(viewport.scale * 100)}%</span>
      </div>
      <p className="fc-hint">{t('flow.editor.canvasHint')}</p>
    </div>
  );
}
