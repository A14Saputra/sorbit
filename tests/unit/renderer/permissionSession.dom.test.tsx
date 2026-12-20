import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PermissionRequestPanel,
  type PermissionPanelOption,
} from '@/renderer/pages/conversation/Messages/components/MessagePermission';
import {
  isAutoAllowSession,
  isPermissionResolved,
  markPermissionResolved,
  resetPermissionSessionStateForTests,
} from '@/renderer/utils/chat/permissionSession';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

const sampleOptions: PermissionPanelOption[] = [
  {
    id: 'allow_once:0',
    value: 'allow_once',
    label: 'Izinkan',
    intent: 'allow-once',
    testId: 'message-acp-permission-option-allow_once',
  },
  {
    id: 'reject_once:1',
    value: 'reject_once',
    label: 'Deny',
    intent: 'reject-once',
    testId: 'message-acp-permission-option-reject_once',
  },
];

describe('permissionSession + PermissionRequestPanel safeguards', () => {
  beforeEach(() => {
    resetPermissionSessionStateForTests();
  });

  it('requires serious confirmation before submitting Deny and allows canceling safely', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    const onResolved = vi.fn();
    render(
      <PermissionRequestPanel
        requestKey='req-deny-1'
        testIdPrefix='message-acp-permission'
        title='Run command'
        operationKind='execute'
        options={sampleOptions}
        onConfirm={onConfirm}
        conversationId='conv-deny'
        confirmReject
        onResolved={onResolved}
      />
    );

    // Clicking Deny shows serious warning instead of submitting immediately
    fireEvent.click(screen.getByTestId('message-acp-permission-option-reject_once'));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByTestId('message-acp-permission-reject-confirm')).toBeInTheDocument();

    // Clicking Batal returns safely to options without rejecting
    fireEvent.click(screen.getByTestId('message-acp-permission-reject-cancel'));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.queryByTestId('message-acp-permission-reject-confirm')).not.toBeInTheDocument();

    // Clicking Deny then "Ya, Tolak Izin" submits rejection
    fireEvent.click(screen.getByTestId('message-acp-permission-option-reject_once'));
    fireEvent.click(screen.getByTestId('message-acp-permission-reject-confirm-submit'));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith('reject_once'));
    expect(onResolved).toHaveBeenCalledTimes(1);
  });

  it('submits Allow immediately on 1 tap and auto-approves subsequent prompts when session auto-allow is enabled', async () => {
    const onConfirm1 = vi.fn().mockResolvedValue(undefined);
    const onResolved1 = vi.fn(() => markPermissionResolved('msg-1'));
    const { unmount } = render(
      <PermissionRequestPanel
        requestKey='req-auto-1'
        testIdPrefix='message-acp-permission'
        title='Command 1'
        operationKind='execute'
        options={sampleOptions}
        onConfirm={onConfirm1}
        conversationId='conv-auto'
        confirmReject
        onResolved={onResolved1}
      />
    );

    fireEvent.click(screen.getByTestId('message-acp-permission-allow-all-session'));
    await waitFor(() => expect(onConfirm1).toHaveBeenCalledWith('allow_once'));
    expect(isAutoAllowSession('conv-auto')).toBe(true);
    expect(isPermissionResolved('msg-1')).toBe(true);
    unmount();

    // Next permission prompt in the same conversation auto-approves without any click
    const onConfirm2 = vi.fn().mockResolvedValue(undefined);
    const onResolved2 = vi.fn(() => markPermissionResolved('msg-2'));
    render(
      <PermissionRequestPanel
        requestKey='req-auto-2'
        testIdPrefix='message-acp-permission'
        title='Command 2'
        operationKind='execute'
        options={sampleOptions}
        onConfirm={onConfirm2}
        conversationId='conv-auto'
        confirmReject
        onResolved={onResolved2}
      />
    );

    await waitFor(() => expect(onConfirm2).toHaveBeenCalledWith('allow_once'));
    expect(onResolved2).toHaveBeenCalledTimes(1);
    expect(isPermissionResolved('msg-2')).toBe(true);
  });
});
