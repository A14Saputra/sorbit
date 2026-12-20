import React, { useEffect, useState } from 'react';
import { Input, Message, Modal } from '@arco-design/web-react';
import { Notebook } from '@icon-park/react';
import {
  saveTextToSorbitMemory,
  usulkanJudulMemori,
  type SimpanMemoriTarget,
} from '@/renderer/utils/chat/sorbitMemory';

interface SaveToMemoryModalProps {
  visible: boolean;
  initialText: string;
  onClose: () => void;
}

const SaveToMemoryModal: React.FC<SaveToMemoryModalProps> = ({ visible, initialText, onClose }) => {
  const [target, setTarget] = useState<SimpanMemoriTarget>('inti');
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible) return;
    const trimmed = initialText.trim();
    setText(trimmed);
    setTitle(usulkanJudulMemori(trimmed));
    setTarget(trimmed.length <= 280 ? 'inti' : 'catatan');
  }, [visible, initialText]);

  const handleSave = async () => {
    if (!text.trim()) {
      Message.warning('Isi memori tidak boleh kosong.');
      return;
    }
    setSaving(true);
    try {
      const res = await saveTextToSorbitMemory({ target, text, title });
      if (!res.ok) {
        Message.error(res.error || 'Gagal menyimpan ke memori.');
        return;
      }
      Message.success(
        target === 'inti' ? 'Tersimpan ke Memori Inti.' : `Tersimpan sebagai catatan: ${res.path || '00-Masuk'}`
      );
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      visible={visible}
      title={
        <div className='flex items-center gap-6px'>
          <Notebook theme='outline' size='16' fill='currentColor' />
          <span>Simpan ke Memori</span>
        </div>
      }
      okText='Simpan'
      cancelText='Batal'
      confirmLoading={saving}
      onOk={() => void handleSave()}
      onCancel={onClose}
      style={{ width: 'min(460px, 92vw)' }}
      unmountOnExit
    >
      <div className='flex flex-col gap-12px'>
        <div className='grid grid-cols-2 gap-8px'>
          <button
            type='button'
            className='text-left px-10px py-8px rd-8px cursor-pointer border border-solid transition-colors'
            style={{
              background: target === 'inti' ? 'var(--color-primary-light-1)' : 'var(--color-fill-2)',
              borderColor: target === 'inti' ? 'var(--color-primary-6)' : 'var(--color-border-2)',
            }}
            onClick={() => setTarget('inti')}
          >
            <div className='text-13px font-[600] text-t-primary'>Memori Inti</div>
            <div className='text-11px text-t-secondary mt-2px'>Selalu diingat tiap chat (poin singkat)</div>
          </button>
          <button
            type='button'
            className='text-left px-10px py-8px rd-8px cursor-pointer border border-solid transition-colors'
            style={{
              background: target === 'catatan' ? 'var(--color-primary-light-1)' : 'var(--color-fill-2)',
              borderColor: target === 'catatan' ? 'var(--color-primary-6)' : 'var(--color-border-2)',
            }}
            onClick={() => setTarget('catatan')}
          >
            <div className='text-13px font-[600] text-t-primary'>Catatan Baru</div>
            <div className='text-11px text-t-secondary mt-2px'>Simpan lengkap di folder 00-Masuk</div>
          </button>
        </div>

        {target === 'catatan' && (
          <div className='flex flex-col gap-4px'>
            <label className='text-12px text-t-secondary'>Judul catatan</label>
            <Input
              value={title}
              onChange={setTitle}
              placeholder='Contoh: Aturan baru proyek freelance'
              maxLength={80}
            />
          </div>
        )}

        <div className='flex flex-col gap-4px'>
          <label className='text-12px text-t-secondary'>
            {target === 'inti' ? 'Poin yang diingat (bisa diringkas dulu)' : 'Isi catatan'}
          </label>
          <Input.TextArea
            value={text}
            onChange={setText}
            autoSize={{ minRows: 3, maxRows: 10 }}
            placeholder='Tulis atau ringkas isi yang ingin diingat AI...'
          />
        </div>
      </div>
    </Modal>
  );
};

export default SaveToMemoryModal;
