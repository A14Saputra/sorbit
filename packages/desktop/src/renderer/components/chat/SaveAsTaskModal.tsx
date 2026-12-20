/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Input, Message, Modal, Select } from '@arco-design/web-react';
import React, { useEffect, useState } from 'react';

interface SaveAsTaskModalProps {
  visible: boolean;
  initialText: string;
  onClose: () => void;
}

function suggestTaskTitle(rawText: string): string {
  const cleaned = rawText
    .split(/\r?\n/)
    .map((line) => line.replace(/^[#>*\-•\d.)\s`]+/, '').replace(/\*\*/g, '').trim())
    .find((line) => line.length >= 4);
  if (!cleaned) return '';
  return cleaned.length > 120 ? `${cleaned.slice(0, 117)}...` : cleaned;
}

const SaveAsTaskModal: React.FC<SaveAsTaskModalProps> = ({ visible, initialText, onClose }) => {
  const [judul, setJudul] = useState('');
  const [kategori, setKategori] = useState('Harian');
  const [prioritas, setPrioritas] = useState<'tinggi' | 'sedang' | 'rendah'>('sedang');
  const [tenggat, setTenggat] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (visible) {
      setJudul(suggestTaskTitle(initialText));
      setKategori('Harian');
      setPrioritas('sedang');
      setTenggat('');
    }
  }, [initialText, visible]);

  const handleSave = async () => {
    const bersih = judul.trim();
    if (!bersih) {
      Message.warning('Judul tugas tidak boleh kosong.');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/tugas-api/tambah', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          judul: bersih,
          kategori,
          prioritas,
          tenggat: tenggat.trim() || undefined,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      Message.success('Masuk ke Papan Tugas Harian!');
      onClose();
    } catch {
      Message.error('Gagal menyimpan tugas.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      visible={visible}
      title='Jadikan Tugas Harian'
      okText='Simpan ke Tugas'
      cancelText='Batal'
      confirmLoading={saving}
      onOk={() => void handleSave()}
      onCancel={onClose}
      style={{ width: 'min(480px, 94vw)' }}
      unmountOnExit
    >
      <div className='flex flex-col gap-10px'>
        <Input.TextArea
          autoSize={{ minRows: 2, maxRows: 4 }}
          placeholder='Tulis judul tugas...'
          value={judul}
          onChange={(v) => setJudul(v)}
        />
        <div className='flex flex-wrap gap-8px'>
          <Select value={kategori} onChange={(v) => setKategori(String(v))} style={{ flex: '1 1 130px' }}>
            <Select.Option value='Harian'>Harian</Select.Option>
            <Select.Option value='Freelance'>Freelance</Select.Option>
            <Select.Option value='Sorbit'>Sorbit</Select.Option>
            <Select.Option value='Pribadi'>Pribadi</Select.Option>
          </Select>
          <Select
            value={prioritas}
            onChange={(v) => setPrioritas(v as 'tinggi' | 'sedang' | 'rendah')}
            style={{ flex: '1 1 130px' }}
          >
            <Select.Option value='tinggi'>Prioritas Tinggi</Select.Option>
            <Select.Option value='sedang'>Sedang</Select.Option>
            <Select.Option value='rendah'>Rendah</Select.Option>
          </Select>
        </div>
        <Input
          placeholder='Tenggat (opsional, mis. Besok 10:00)'
          value={tenggat}
          onChange={(v) => setTenggat(v)}
        />
      </div>
    </Modal>
  );
};

export default SaveAsTaskModal;
