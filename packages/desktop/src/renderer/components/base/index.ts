/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Sorbit 基础组件库统一导出 / Sorbit base components unified exports
 *
 * 提供所有基础组件和类型的统一导出入口
 * Provides unified export entry for all base components and types
 */

// ==================== 组件导出 / Component Exports ====================

export { default as SorbitModal } from './SorbitModal';
export { default as SorbitCollapse } from './SorbitCollapse';
export { default as SorbitSelect } from './SorbitSelect';
export { default as SorbitScrollArea } from './SorbitScrollArea';
export { default as SorbitSteps } from './SorbitSteps';
export { default as SorbitSearchInput } from './SorbitSearchInput';
export { default as SorbitInlineSearchInput } from './SorbitInlineSearchInput';

// ==================== 类型导出 / Type Exports ====================

// SorbitModal 类型 / SorbitModal types
export type {
  ModalSize,
  ModalHeaderConfig,
  ModalFooterConfig,
  ModalContentStyleConfig,
  SorbitModalProps,
} from './SorbitModal';
export { MODAL_SIZES } from './SorbitModal';

// SorbitCollapse 类型 / SorbitCollapse types
export type { SorbitCollapseProps, SorbitCollapseItemProps } from './SorbitCollapse';

// SorbitSelect 类型 / SorbitSelect types
export type { SorbitSelectProps } from './SorbitSelect';

// SorbitSteps 类型 / SorbitSteps types
export type { SorbitStepsProps } from './SorbitSteps';

// SorbitSearchInput 类型 / SorbitSearchInput types
export type { SorbitSearchInputProps } from './SorbitSearchInput';

// SorbitInlineSearchInput 类型 / SorbitInlineSearchInput types
export type { SorbitInlineSearchInputProps } from './SorbitInlineSearchInput';
