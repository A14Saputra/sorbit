import { beforeEach, describe, expect, it } from 'vitest';
import {
  hasPrivacyPin,
  isScreenLocked,
  isValidPinFormat,
  lockScreen,
  removePrivacyPin,
  resetPrivacyLockForTests,
  setPrivacyPin,
  unlockScreen,
} from '@/renderer/utils/ui/privacyLock';

describe('privacyLock helpers', () => {
  beforeEach(() => {
    resetPrivacyLockForTests();
  });

  it('validates 4-8 digit numeric PINs only', () => {
    expect(isValidPinFormat('1234')).toBe(true);
    expect(isValidPinFormat('12345678')).toBe(true);
    expect(isValidPinFormat('123')).toBe(false);
    expect(isValidPinFormat('12ab')).toBe(false);
    expect(isValidPinFormat('123456789')).toBe(false);
  });

  it('sets PIN hash, locks screen, rejects wrong PIN, unlocks with right PIN, and removes PIN safely', async () => {
    expect(hasPrivacyPin()).toBe(false);
    expect(lockScreen()).toBe(false);

    expect(await setPrivacyPin('2468')).toBe(true);
    expect(hasPrivacyPin()).toBe(true);
    expect(lockScreen()).toBe(true);
    expect(isScreenLocked()).toBe(true);

    expect(await unlockScreen('0000')).toBe(false);
    expect(isScreenLocked()).toBe(true);

    expect(await unlockScreen('2468')).toBe(true);
    expect(isScreenLocked()).toBe(false);

    expect(await removePrivacyPin('9999')).toBe(false);
    expect(hasPrivacyPin()).toBe(true);

    expect(await removePrivacyPin('2468')).toBe(true);
    expect(hasPrivacyPin()).toBe(false);
  });
});
