/**
 * Mini Graph View — peta jaringan catatan [[Wikilink]] ringan berbasis SVG murni.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Button, Modal, Switch } from '@arco-design/web-react';
import { Search } from '@icon-park/react';
import {
  computeMiniGraphLayout,
  type MiniGraphEdgeInput,
  type MiniGraphNodeInput,
} from './catatanUtils';

type Props = {
  visible: boolean;
  onClose: () => void;
  onSelectNote: (notePath: string) => void;
  activePath?: string | null;
};

type GrafApiResp = {
  nodes: MiniGraphNodeInput[];
  edges: MiniGraphEdgeInput[];
};

const FOLDER_COLORS: Array<{ match: (folder: string, id: string) => boolean; color: string; label: string }> = [
  { match: (_f, id) => id === '00-Memori-Inti.md', color: '#22d3ee', label: 'Memori Inti' },
  { match: (f) => f.includes('Trading'), color: '#f59e0b', label: 'Trading' },
  { match: (f) => f.includes('Shorts') || f.includes('YouTube'), color: '#f472b6', label: 'YouTube Shorts' },
  { match: (f) => f.includes('Freelance'), color: '#34d399', label: 'Freelance' },
  { match: (f) => f.includes('Belajar'), color: '#a78bfa', label: 'Belajar' },
  { match: (f) => f === '00-Masuk', color: '#38bdf8', label: 'Catatan Masuk' },
  { match: (f) => f === '50-Percakapan', color: '#94a3b8', label: 'Percakapan' },
];

function warnaNode(folder: string, id: string): string {
  const found = FOLDER_COLORS.find((item) => item.match(folder, id));
  return found ? found.color : '#818cf8';
}

const VIEW_W = 640;
const VIEW_H = 440;

const CatatanGraphModal: React.FC<Props> = ({ visible, onClose, onSelectNote, activePath }) => {
  const [data, setData] = useState<GrafApiResp>({ nodes: [], edges: [] });
  const [memuat, setMemuat] = useState(false);
  const [sertakanPercakapan, setSertakanPercakapan] = useState(false);
  const [filterTeks, setFilterTeks] = useState('');
  const [hoverId, setHoverId] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    let batal = false;
    setMemuat(true);
    fetch(`/catatan-api/graf?percakapan=${sertakanPercakapan ? '1' : '0'}`, { cache: 'no-store' })
      .then((r): Promise<GrafApiResp> =>
        r.ok ? (r.json() as Promise<GrafApiResp>) : Promise.resolve<GrafApiResp>({ nodes: [], edges: [] })
      )
      .then((resp) => {
        if (!batal && Array.isArray(resp.nodes)) {
          setData({ nodes: resp.nodes, edges: Array.isArray(resp.edges) ? resp.edges : [] });
        }
      })
      .catch(() => {
        if (!batal) setData({ nodes: [], edges: [] });
      })
      .finally(() => {
        if (!batal) setMemuat(false);
      });
    return () => {
      batal = true;
    };
  }, [visible, sertakanPercakapan]);

  const positioned = useMemo(
    () => computeMiniGraphLayout(data.nodes, data.edges, VIEW_W, VIEW_H),
    [data.nodes, data.edges]
  );

  const nodeById = useMemo(() => {
    const map = new Map<string, (typeof positioned)[number]>();
    for (const n of positioned) map.set(n.id, n);
    return map;
  }, [positioned]);

  const query = filterTeks.trim().toLowerCase();
  const focusId = hoverId || activePath || null;

  const connectedToFocus = useMemo(() => {
    const set = new Set<string>();
    if (!focusId) return set;
    set.add(focusId);
    for (const e of data.edges) {
      if (e.source === focusId) set.add(e.target);
      if (e.target === focusId) set.add(e.source);
    }
    return set;
  }, [focusId, data.edges]);

  return (
    <Modal
      visible={visible}
      title='Peta Catatan (Mini Graph View)'
      footer={
        <div className='flex items-center justify-between gap-8px flex-wrap'>
          <span className='text-11px text-t-secondary'>
            Ketuk titik catatan mana pun untuk membukanya · {data.nodes.length} catatan · {data.edges.length} tautan
          </span>
          <Button size='small' type='secondary' onClick={onClose}>
            Tutup
          </Button>
        </div>
      }
      onCancel={onClose}
      style={{ width: 'min(720px, 95vw)' }}
      unmountOnExit
    >
      <div className='flex flex-col gap-10px'>
        {/* Kontrol cari & toggle percakapan */}
        <div className='flex items-center justify-between gap-8px flex-wrap'>
          <div className='flex items-center gap-6px px-10px h-32px rd-8px bg-fill-2 flex-1 min-w-160px'>
            <Search theme='outline' size='14' fill='currentColor' className='text-t-secondary shrink-0' />
            <input
              className='flex-1 bg-transparent outline-none text-12px text-t-primary'
              placeholder='Sorot catatan atau #tag…'
              value={filterTeks}
              onChange={(e) => setFilterTeks(e.target.value)}
            />
          </div>
          <label className='inline-flex items-center gap-6px text-12px text-t-secondary cursor-pointer select-none'>
            <Switch size='small' checked={sertakanPercakapan} onChange={setSertakanPercakapan} />
            <span>Tampilkan Percakapan</span>
          </label>
        </div>

        {/* Kanvas SVG */}
        <div
          className='relative w-full rd-12px overflow-hidden border border-solid border-[var(--color-border-2)]'
          style={{
            background:
              'radial-gradient(circle at 50% 35%, rgba(var(--sorbit-accent-rgb, 139, 92, 246), 0.14), rgba(7, 11, 24, 0.92) 72%)',
            minHeight: 300,
          }}
        >
          {memuat ? (
            <div className='h-320px flex items-center justify-center text-13px text-t-secondary'>
              Menyusun peta keterkaitan catatan…
            </div>
          ) : positioned.length === 0 ? (
            <div className='h-320px flex items-center justify-center text-13px text-t-secondary px-16px text-center'>
              Belum ada catatan untuk dipetakan.
            </div>
          ) : (
            <svg
              viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
              className='w-full h-auto block'
              style={{ maxHeight: '56vh', touchAction: 'manipulation' }}
              role='img'
              aria-label='Peta keterkaitan catatan Sorbit'
            >
              {/* Garis tautan antar catatan */}
              {data.edges.map((edge) => {
                const a = nodeById.get(edge.source);
                const b = nodeById.get(edge.target);
                if (!a || !b) return null;
                const disorot = focusId && (edge.source === focusId || edge.target === focusId);
                return (
                  <line
                    key={`${edge.source}::${edge.target}`}
                    x1={a.x}
                    y1={a.y}
                    x2={b.x}
                    y2={b.y}
                    stroke={disorot ? '#38bdf8' : 'rgba(148, 163, 184, 0.35)'}
                    strokeWidth={disorot ? 2 : 1.1}
                    strokeOpacity={focusId && !disorot ? 0.18 : 0.85}
                  />
                );
              })}

              {/* Titik catatan */}
              {positioned.map((node) => {
                const cocokQuery =
                  !query ||
                  node.judul.toLowerCase().includes(query) ||
                  node.tags.some((t) => t.includes(query.replace(/^#/, '')));
                const redup = (query && !cocokQuery) || (focusId && !connectedToFocus.has(node.id));
                const aktif = node.id === activePath;
                const fill = warnaNode(node.folder, node.id);
                const labelPendek = node.judul.length > 20 ? `${node.judul.slice(0, 18)}…` : node.judul;

                return (
                  <g
                    key={node.id}
                    transform={`translate(${node.x}, ${node.y})`}
                    style={{ cursor: 'pointer', opacity: redup ? 0.24 : 1, transition: 'opacity 0.15s ease' }}
                    onMouseEnter={() => setHoverId(node.id)}
                    onMouseLeave={() => setHoverId(null)}
                    onClick={() => {
                      onClose();
                      onSelectNote(node.id);
                    }}
                  >
                    {aktif && (
                      <circle r={node.radius + 5} fill='none' stroke='#22d3ee' strokeWidth={1.6} strokeOpacity={0.85} />
                    )}
                    <circle
                      r={node.radius}
                      fill={fill}
                      stroke='rgba(255,255,255,0.65)'
                      strokeWidth={node.derajat > 0 ? 1.5 : 0.8}
                    />
                    <text
                      y={node.radius + 13}
                      textAnchor='middle'
                      fill='#e2e8f0'
                      fontSize={node.derajat > 0 || aktif ? 10.5 : 9.5}
                      fontWeight={aktif || node.derajat > 1 ? 600 : 400}
                      style={{ pointerEvents: 'none', userSelect: 'none' }}
                    >
                      {labelPendek}
                    </text>
                  </g>
                );
              })}
            </svg>
          )}
        </div>

        {/* Legenda warna folder + tips wikilink */}
        <div className='flex items-center justify-between gap-8px flex-wrap'>
          <div className='flex items-center gap-10px flex-wrap'>
            {FOLDER_COLORS.slice(0, 6).map((item) => (
              <span key={item.label} className='inline-flex items-center gap-4px text-11px text-t-secondary'>
                <span className='size-8px rd-full inline-block' style={{ background: item.color }} />
                <span>{item.label}</span>
              </span>
            ))}
          </div>
          {data.edges.length === 0 && !memuat && (
            <span className='text-11px text-t-tertiary'>
              Tips: tulis <code>[[Judul Catatan]]</code> di dalam catatan agar garis hubungan muncul di peta.
            </span>
          )}
        </div>
      </div>
    </Modal>
  );
};

export default CatatanGraphModal;
