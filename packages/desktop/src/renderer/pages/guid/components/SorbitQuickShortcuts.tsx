import React, { useState } from 'react';
import { Button, Input, Message, Modal, Switch } from '@arco-design/web-react';
import { Delete, Edit, Lightning, Plus, SettingTwo } from '@icon-park/react';
import {
  buatIdShortcut,
  loadSorbitShortcuts,
  resetSorbitShortcuts,
  saveSorbitShortcuts,
  type SorbitShortcut,
} from '@/renderer/utils/chat/sorbitShortcuts';

interface SorbitQuickShortcutsProps {
  onRunShortcut: (shortcut: SorbitShortcut) => void;
  disabled?: boolean;
}

const SorbitQuickShortcuts: React.FC<SorbitQuickShortcutsProps> = ({ onRunShortcut, disabled = false }) => {
  const [shortcuts, setShortcuts] = useState<SorbitShortcut[]>(() => loadSorbitShortcuts());
  const [manageOpen, setManageOpen] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [formLabel, setFormLabel] = useState('');
  const [formPrompt, setFormPrompt] = useState('');
  const [formAutoSend, setFormAutoSend] = useState(true);
  const [formOpen, setFormOpen] = useState(false);

  const bukaTambah = () => {
    setEditingId(null);
    setFormLabel('');
    setFormPrompt('');
    setFormAutoSend(true);
    setFormOpen(true);
  };

  const bukaUbah = (item: SorbitShortcut) => {
    setEditingId(item.id);
    setFormLabel(item.label);
    setFormPrompt(item.prompt);
    setFormAutoSend(item.autoSend);
    setFormOpen(true);
  };

  const simpanForm = () => {
    const label = formLabel.trim();
    const prompt = formPrompt.trim();
    if (!label || !prompt) {
      Message.warning('Nama tombol dan instruksi wajib diisi.');
      return;
    }

    const next = editingId
      ? shortcuts.map((s) => (s.id === editingId ? { ...s, label, prompt, autoSend: formAutoSend } : s))
      : [...shortcuts, { id: buatIdShortcut(label), label, prompt, autoSend: formAutoSend }];

    const saved = saveSorbitShortcuts(next);
    setShortcuts(saved);
    setFormOpen(false);
    Message.success(editingId ? 'Pintasan diperbarui.' : 'Pintasan ditambahkan.');
  };

  const hapusItem = (id: string) => {
    const sisa = shortcuts.filter((s) => s.id !== id);
    if (sisa.length === 0) {
      const defaults = resetSorbitShortcuts();
      setShortcuts(defaults);
      Message.info('Pintasan dikembalikan ke bawaan.');
      return;
    }
    setShortcuts(saveSorbitShortcuts(sisa));
    Message.success('Pintasan dihapus.');
  };

  const resetSemua = () => {
    setShortcuts(resetSorbitShortcuts());
    Message.success('Pintasan dikembalikan ke bawaan.');
  };

  return (
    <div className='mt-14px w-full' data-testid='sorbit-quick-shortcuts'>
      <div
        className='flex items-center gap-6px overflow-x-auto md:flex-wrap md:justify-center pb-2px px-2px'
        style={{ scrollbarWidth: 'none' }}
      >
        {shortcuts.map((item) => (
          <button
            key={item.id}
            type='button'
            disabled={disabled}
            title={item.autoSend ? `1 ketuk langsung jalan: ${item.label}` : `Isi ke kotak chat: ${item.label}`}
            style={{
              appearance: 'none',
              WebkitAppearance: 'none',
              background: 'var(--color-fill-2)',
              borderColor: 'var(--color-border-2)',
            }}
            className='shrink-0 inline-flex items-center gap-5px px-11px h-30px rd-999px text-12px text-t-secondary border border-solid cursor-pointer hover:bg-fill-3 hover:text-t-primary active:bg-fill-4 transition-colors disabled:opacity-50 disabled:cursor-not-allowed'
            onClick={() => onRunShortcut(item)}
            data-testid={`sorbit-shortcut-${item.id}`}
          >
            <Lightning
              theme={item.autoSend ? 'filled' : 'outline'}
              size='12'
              fill={item.autoSend ? 'var(--sorbit-accent-text, rgb(var(--primary-6)))' : 'currentColor'}
            />
            <span>{item.label}</span>
          </button>
        ))}

        <button
          type='button'
          title='Atur tombol pintasan aksi'
          style={{
            appearance: 'none',
            WebkitAppearance: 'none',
          }}
          className='shrink-0 inline-flex items-center gap-4px px-10px h-30px rd-999px text-12px text-t-tertiary bg-transparent border border-dashed border-[var(--color-border-2)] cursor-pointer hover:text-t-primary hover:bg-fill-2 transition-colors'
          onClick={() => setManageOpen(true)}
          data-testid='sorbit-shortcuts-manage-btn'
        >
          <SettingTwo theme='outline' size='12' fill='currentColor' />
          <span>Atur</span>
        </button>
      </div>

      {/* Modal Kelola Daftar Pintasan */}
      <Modal
        visible={manageOpen}
        title='Pintasan Aksi (1 Ketuk)'
        footer={
          <div className='flex items-center justify-between w-full'>
            <Button size='small' type='text' onClick={resetSemua}>
              Reset Bawaan
            </Button>
            <div className='flex items-center gap-8px'>
              <Button size='small' type='secondary' onClick={() => setManageOpen(false)}>
                Tutup
              </Button>
              <Button
                size='small'
                type='primary'
                icon={<Plus theme='outline' size='14' fill='currentColor' />}
                onClick={bukaTambah}
              >
                Tambah
              </Button>
            </div>
          </div>
        }
        onCancel={() => setManageOpen(false)}
        style={{ width: 'min(480px, 92vw)' }}
        unmountOnExit
      >
        <div className='flex flex-col gap-8px max-h-360px overflow-y-auto'>
          <div className='text-12px text-t-secondary mb-2px'>
            Ikon petir menyala = langsung kirim begitu diketuk. Ikon garis = isi kotak chat dulu supaya Bos bisa tambah
            link/topik.
          </div>
          {shortcuts.map((item) => (
            <div
              key={item.id}
              className='flex items-start gap-8px p-10px rd-8px bg-fill-1 border border-solid border-[var(--color-border-2)]'
            >
              <div className='flex-1 min-w-0'>
                <div className='flex items-center gap-6px'>
                  <Lightning
                    theme={item.autoSend ? 'filled' : 'outline'}
                    size='13'
                    fill={item.autoSend ? 'var(--sorbit-accent-text, rgb(var(--primary-6)))' : 'currentColor'}
                  />
                  <span className='text-13px font-[600] text-t-primary truncate'>{item.label}</span>
                  <span className='text-11px text-t-tertiary'>
                    {item.autoSend ? '· Langsung jalan' : '· Isi kotak chat'}
                  </span>
                </div>
                <div className='text-12px text-t-secondary mt-3px line-clamp-2'>{item.prompt}</div>
              </div>
              <div className='flex items-center gap-4px shrink-0'>
                <Button
                  size='mini'
                  type='text'
                  icon={<Edit theme='outline' size='14' />}
                  onClick={() => bukaUbah(item)}
                  aria-label={`Ubah ${item.label}`}
                />
                <Button
                  size='mini'
                  type='text'
                  status='danger'
                  icon={<Delete theme='outline' size='14' />}
                  onClick={() => hapusItem(item.id)}
                  aria-label={`Hapus ${item.label}`}
                />
              </div>
            </div>
          ))}
        </div>
      </Modal>

      {/* Modal Tambah / Ubah 1 Pintasan */}
      <Modal
        visible={formOpen}
        title={editingId ? 'Ubah Pintasan Aksi' : 'Tambah Pintasan Aksi'}
        okText='Simpan'
        cancelText='Batal'
        onOk={simpanForm}
        onCancel={() => setFormOpen(false)}
        style={{ width: 'min(440px, 92vw)' }}
        unmountOnExit
      >
        <div className='flex flex-col gap-12px'>
          <div className='flex flex-col gap-4px'>
            <label className='text-12px text-t-secondary'>Nama tombol (singkat)</label>
            <Input
              value={formLabel}
              onChange={setFormLabel}
              placeholder='Contoh: Cek Balasan Klien'
              maxLength={40}
            />
          </div>
          <div className='flex flex-col gap-4px'>
            <label className='text-12px text-t-secondary'>Instruksi untuk agen</label>
            <Input.TextArea
              value={formPrompt}
              onChange={setFormPrompt}
              autoSize={{ minRows: 3, maxRows: 8 }}
              placeholder='Tulis perintah yang akan dijalankan agen saat tombol diketuk...'
            />
          </div>
          <div className='flex items-center justify-between gap-10px px-10px py-8px rd-8px bg-fill-2'>
            <div>
              <div className='text-13px font-[500] text-t-primary'>Langsung kirim saat diketuk</div>
              <div className='text-11px text-t-secondary'>
                Matikan jika ingin menempel link atau melengkapi teks dulu
              </div>
            </div>
            <Switch checked={formAutoSend} onChange={setFormAutoSend} />
          </div>
        </div>
      </Modal>
    </div>
  );
};

export default SorbitQuickShortcuts;
