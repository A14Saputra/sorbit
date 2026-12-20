/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Button, Card, Typography } from '@arco-design/web-react';
import { Attention, CheckOne } from '@icon-park/react';
import classNames from 'classnames';
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  enableAutoAllowSession,
  isAutoAllowSession,
  isRejectOption,
  pickAllowOption,
  subscribeAutoAllowSession,
} from '@/renderer/utils/chat/permissionSession';
import styles from './PermissionRequestPanel.module.css';
import {
  getPermissionOptionsIdentity,
  type PermissionOperationKind,
  type PermissionPanelOption,
} from './permissionOptions';

const { Text } = Typography;

type PermissionRequestPanelProps = {
  requestKey: string;
  testIdPrefix: 'message-permission' | 'message-acp-permission';
  title: string;
  description?: string;
  operationKind: PermissionOperationKind;
  detail?: string;
  /** i18n key for the detail block label; defaults to messages.command. Lets a
   *  non-command payload (e.g. a raw tool input dump) carry an accurate label. */
  detailLabelKey?: string;
  options: PermissionPanelOption[];
  onConfirm: (optionValue: string) => Promise<void>;
  /** Conversation ID to scope "Izinkan semua di chat ini" auto-allow behavior. */
  conversationId?: string;
  /** Require a serious confirmation warning before sending Deny/Reject. */
  confirmReject?: boolean;
  /** Invoked after a response is successfully sent so the list can dismiss the card. */
  onResolved?: () => void;
};

export const PermissionRequestPanel: React.FC<PermissionRequestPanelProps> = ({
  requestKey,
  testIdPrefix,
  title,
  description,
  operationKind,
  detail,
  detailLabelKey,
  options,
  onConfirm,
  conversationId,
  confirmReject = false,
  onResolved,
}) => {
  const { t } = useTranslation();
  const optionsIdentity = getPermissionOptionsIdentity(options);
  const [isResponding, setIsResponding] = useState(false);
  const [hasResponded, setHasResponded] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [pendingRejectOption, setPendingRejectOption] = useState<PermissionPanelOption | null>(null);
  const [autoAllowActive, setAutoAllowActive] = useState<boolean>(() => isAutoAllowSession(conversationId));
  const respondingRef = useRef(false);
  const requestEpochRef = useRef(0);
  const optionsEpochRef = useRef(0);
  const autoSubmittedKeyRef = useRef<string | null>(null);
  const optionsLabelId = useId();

  const bestAllowOption = useMemo(() => pickAllowOption(options), [options]);

  useEffect(() => {
    setAutoAllowActive(isAutoAllowSession(conversationId));
    return subscribeAutoAllowSession(() => {
      setAutoAllowActive(isAutoAllowSession(conversationId));
    });
  }, [conversationId]);

  useEffect(() => {
    requestEpochRef.current += 1;
    respondingRef.current = false;
    autoSubmittedKeyRef.current = null;
    setIsResponding(false);
    setHasResponded(false);
    setHasError(false);
    setSubmittingId(null);
    setPendingRejectOption(null);
  }, [requestKey]);

  useEffect(() => {
    optionsEpochRef.current += 1;
    setHasError(false);
    setHasResponded(false);
    setPendingRejectOption(null);
  }, [optionsIdentity]);

  const submitOption = useCallback(
    async (option: PermissionPanelOption) => {
      if (respondingRef.current || hasResponded || option.disabled) return;

      const requestEpoch = requestEpochRef.current;
      const optionsEpoch = optionsEpochRef.current;
      respondingRef.current = true;
      setIsResponding(true);
      setSubmittingId(option.id);
      setPendingRejectOption(null);
      setHasError(false);

      try {
        await onConfirm(option.value);
        if (requestEpochRef.current === requestEpoch && optionsEpochRef.current === optionsEpoch) {
          setHasResponded(true);
          onResolved?.();
        }
      } catch {
        if (requestEpochRef.current === requestEpoch && optionsEpochRef.current === optionsEpoch) {
          setHasError(true);
        }
      } finally {
        if (requestEpochRef.current === requestEpoch) {
          respondingRef.current = false;
          setIsResponding(false);
          setSubmittingId(null);
        }
      }
    },
    [hasResponded, onConfirm, onResolved]
  );

  // Auto-approve subsequent permission prompts in the same conversation once
  // Bos opted into "Izinkan semua di chat ini".
  useEffect(() => {
    if (!autoAllowActive || !bestAllowOption || hasResponded || hasError) return;
    const dedupKey = `${requestKey}:${optionsIdentity}`;
    if (autoSubmittedKeyRef.current === dedupKey) return;
    autoSubmittedKeyRef.current = dedupKey;
    void submitOption(bestAllowOption);
  }, [autoAllowActive, bestAllowOption, hasError, hasResponded, optionsIdentity, requestKey, submitOption]);

  const handleOptionClick = (option: PermissionPanelOption) => {
    if (respondingRef.current || hasResponded || option.disabled) return;
    if (confirmReject && isRejectOption(option)) {
      setPendingRejectOption(option);
      return;
    }
    void submitOption(option);
  };

  const handleAllowAllForSession = () => {
    if (!conversationId || !bestAllowOption || respondingRef.current || hasResponded) return;
    enableAutoAllowSession(conversationId);
    void submitOption(bestAllowOption);
  };

  return (
    <Card className={styles.card} bordered={false} data-testid={`${testIdPrefix}-card`}>
      <div className={styles.panel} aria-busy={isResponding}>
        <div className={styles.heading}>
          <div className={styles.titleRow}>
            <Text className={styles.title}>{title}</Text>
            <Text className={styles.operationBadge}>{operationKind}</Text>
          </div>
          {description && <Text className={styles.description}>{description}</Text>}
        </div>

        {detail && (
          <div className={styles.detailBlock}>
            <Text className={styles.detailLabel}>{t(detailLabelKey || 'messages.command')}</Text>
            <code className={styles.detail} dir='auto'>
              {detail}
            </code>
          </div>
        )}

        {!hasResponded && pendingRejectOption && (
          <div
            className={styles.rejectWarningBox}
            role='alertdialog'
            aria-live='assertive'
            data-testid={`${testIdPrefix}-reject-confirm`}
          >
            <div className={styles.rejectWarningHeader}>
              <Attention theme='filled' size='18' aria-hidden='true' style={{ flexShrink: 0, marginTop: 1 }} />
              <span>Peringatan: Yakin mau menolak izin ini?</span>
            </div>
            <div className={styles.rejectWarningDesc}>
              Jika memilih <strong>{pendingRejectOption.label}</strong>, agen tidak bisa menjalankan langkah ini dan
              proses yang sedang berjalan bisa terhenti atau gagal. Ketuk <strong>Batal</strong> bila tadi tidak
              sengaja tertekan.
            </div>
            <div className={styles.rejectWarningActions}>
              <Button
                type='secondary'
                disabled={isResponding}
                data-testid={`${testIdPrefix}-reject-cancel`}
                onClick={() => setPendingRejectOption(null)}
              >
                Batal (Kembali)
              </Button>
              <Button
                type='primary'
                status='danger'
                loading={isResponding}
                data-testid={`${testIdPrefix}-reject-confirm-submit`}
                onClick={() => void submitOption(pendingRejectOption)}
              >
                Ya, Tolak Izin
              </Button>
            </div>
          </div>
        )}

        {!hasResponded && !pendingRejectOption && (
          <>
            <fieldset className={styles.optionsFieldset} disabled={isResponding}>
              <legend id={optionsLabelId} className={styles.optionsLegend}>
                {t('messages.chooseAction')}
              </legend>
              {options.length > 0 ? (
                <div
                  className={styles.optionsGroup}
                  role='group'
                  aria-labelledby={optionsLabelId}
                  data-testid={`${testIdPrefix}-options`}
                >
                  {options.map((option) => (
                    <Button
                      key={option.id}
                      className={styles.optionButton}
                      data-testid={option.testId}
                      data-disabled={Boolean(option.disabled || isResponding)}
                      disabled={option.disabled || isResponding}
                      loading={submittingId === option.id}
                      onClick={() => handleOptionClick(option)}
                    >
                      <span className={styles.optionLabel}>{option.label}</span>
                    </Button>
                  ))}
                </div>
              ) : (
                <Text className={styles.emptyState}>{t('messages.noOptionsAvailable')}</Text>
              )}
            </fieldset>

            {conversationId && bestAllowOption && !autoAllowActive && (
              <Button
                className={styles.autoAllowButton}
                disabled={isResponding}
                data-testid={`${testIdPrefix}-allow-all-session`}
                onClick={handleAllowAllForSession}
              >
                Izinkan semua di chat ini (Cukup sekali)
              </Button>
            )}

            {hasError && (
              <div
                className={classNames(styles.feedback, styles.error)}
                role='alert'
                aria-live='assertive'
                data-testid={`${testIdPrefix}-error`}
              >
                <Attention theme='outline' size='16' aria-hidden='true' />
                <span>{t('messages.permissionResponseFailed')}</span>
              </div>
            )}
          </>
        )}

        {hasResponded && (
          <div
            className={classNames(styles.feedback, styles.success)}
            role='status'
            aria-live='polite'
            data-testid={`${testIdPrefix}-status`}
          >
            <CheckOne theme='outline' size='16' aria-hidden='true' />
            <span>{t('messages.responseSentSuccessfully')}</span>
          </div>
        )}
      </div>
    </Card>
  );
};
