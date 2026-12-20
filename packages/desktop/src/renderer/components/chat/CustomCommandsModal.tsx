/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Button, Input, Message, Modal } from '@arco-design/web-react';
import { Delete, Plus } from '@icon-park/react';
import React, { useEffect, useState } from 'react';
import {
  loadCustomSlashCommands,
  normalizeCommandSlug,
  resetCustomSlashCommands,
  saveCustomSlashCommands,
  subscribeCustomSlashCommands,
  type CustomSlashCommand,
} from '@/renderer/utils/chat/customCommands';

interface CustomCommandsModalProps {
  visible: boolean;
  onClose: () => void;
  onUsePrompt: (prompt: string) => void;
}

const CustomCommandsModal: React.FC<CustomCommandsModalProps> = ({ visible, onClose, onUsePrompt }) => {
  const [commands, setCommands] = useState<CustomSlashCommand[]>(() => loadCustomSlashCommands());
  const [nameInput, setNameInput] = useState('');
  const [descInput, setDescInput] = useState('');
  const [promptInput, setPromptInput] = useState('');

  useEffect(() => {
    if (!visible) return;
    setCommands(loadCustomSlashCommands());
    return subscribeCustomSlashCommands(() => {
      setCommands(loadCustomSlashCommands());
    });
  }, [visible]);

  const handleAdd = () => {
    const slug = normalizeCommandSlug(nameInput);
    const prompt = promptInput.trim();
    if (!slug) {
      Message.warning('Nama perintah harus diisi (huruf/angka, mis. bid atau ringkas).');
      return;
    }
    if (!prompt) {
      Message.warning('Isi template instruksi tidak boleh kosong.');
      return;
    }
    const existingIdx = commands.findIndex((c) => c.name === slug);
    const nextItem: CustomSlashCommand = {
      id: existingIdx >= 0 ? commands[existingIdx].id : `cmd-${Date.now()}`,
      name: slug,
      description: descInput.trim() || `Template perintah /${slug}`,
      prompt,
    };
    const nextList =
      existingIdx >= 0
        ? commands.map((c, idx) => (idx === existingIdx ? nextItem : c))
        : [nextItem, ...commands];
    saveCustomSlashCommands(nextList);
    setCommands(nextList);
    setNameInput('');
    setDescInput('');
    setPromptInput('');
    Message.success(`Perintah /${slug} tersimpan`);
  };

  const handleDelete = (id: string) => {
    const next = commands.filter((c) => c.id !== id);
    saveCustomSlashCommands(next);
    setCommands(next);
  };

  const handleReset = () => {
    const defaults = resetCustomSlashCommands();
    setCommands(defaults);
    Message.success('Daftar perintah dikembalikan ke bawaan.');
  };

  return (
    <Modal
      visible={visible}
      onCancel={onClose}
      title='Pustaka Perintah Cepat (/perintah)'
      footer={
        <div className='flex items-center justify-between'>
          <Button size='small' type='text' onClick={handleReset}>
            Reset Bawaan
          </Button>
          <Button size='small' type='primary' onClick={onClose}>
            Selesai
          </Button>
        </div>
      }
      style={{ width: 'min(540px, 94vw)' }}
      unmountOnExit
    >
      <div className='flex flex-col gap-12px'>
        <div className='text-12px text-t-secondary'>
          Ketik <strong>/nama</strong> di chat mana pun untuk memanggil template instruksi ini, atau ketuk{' '}
          <strong>Pakai</strong> di bawah.
        </div>

        {/* Form tambah perintah baru */}
        <div
          className='p-10px rd-10px flex flex-col gap-8px'
          style={{ background: 'var(--color-fill-2)', border: '1px solid var(--color-border-2)' }}
        >
          <div className='flex flex-wrap gap-8px'>
            <Input
              size='small'
              prefix='/'
              placeholder='nama (mis. proposal)'
              value={nameInput}
              onChange={(v) => setNameInput(v)}
              style={{ flex: '1 1 140px' }}
            />
            <Input
              size='small'
              placeholder='Deskripsi singkat (opsional)'
              value={descInput}
              onChange={(v) => setDescInput(v)}
              style={{ flex: '2 1 180px' }}
            />
          </div>
          <Input.TextArea
            autoSize={{ minRows: 2, maxRows: 4 }}
            placeholder='Isi instruksi otomatis yang dimasukkan saat perintah dipilih...'
            value={promptInput}
            onChange={(v) => setPromptInput(v)}
          />
          <div className='flex justify-end'>
            <Button
              size='small'
              type='primary'
              icon={<Plus theme='outline' size='13' />}
              onClick={handleAdd}
              disabled={!nameInput.trim() || !promptInput.trim()}
            >
              Simpan Perintah
            </Button>
          </div>
        </div>

        {/* Daftar perintah */}
        <div className='max-h-42vh overflow-y-auto flex flex-col gap-8px'>
          {commands.map((cmd) => (
            <div
              key={cmd.id}
              className='p-10px rd-10px flex items-start justify-between gap-8px'
              style={{ background: 'var(--color-fill-1)', border: '1px solid var(--color-border-2)' }}
            >
              <div className='min-w-0 flex-1'>
                <div className='text-13px font-600 text-t-primary'>/{cmd.name}</div>
                <div className='text-11px text-t-secondary mt-2px'>{cmd.description}</div>
                <div className='text-11px text-t-tertiary mt-4px line-clamp-2'>{cmd.prompt}</div>
              </div>
              <div className='flex items-center gap-4px shrink-0'>
                <Button
                  size='mini'
                  type='primary'
                  onClick={() => {
                    onUsePrompt(cmd.prompt);
                    onClose();
                  }}
                >
                  Pakai
                </Button>
                <Button
                  size='mini'
                  type='text'
                  status='danger'
                  icon={<Delete theme='outline' size='13' />}
                  onClick={() => handleDelete(cmd.id)}
                />
              </div>
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
};

export default CustomCommandsModal;
