/* Portado do OpenBot (Synthetify Labs). Ver src/styles/openbot/NOTICE-OPENBOT.md */

/**
 * Primitivas com a aparência do OpenBot, em React.
 *
 * Um arquivo por componente, export nomeado, mesmas classes `.ui-*` do CSS
 * portado em src/styles/openbot/. Quem precisar de uma primitiva que ainda
 * não existe usa as classes direto e avisa o dono desta pasta — não cria uma
 * cópia própria.
 */

export { Button, Spinner, buttonVariants, type ButtonProps, type ButtonVariantOptions, type ObButtonSize, type ObButtonVariant, type SpinnerProps } from "./Button";
export { IconButton, type IconButtonProps, type IconButtonSize } from "./IconButton";
export { Tooltip, type TooltipPlacement, type TooltipProps } from "./Tooltip";
export { Dialog, type DialogProps } from "./Dialog";
export { ConfirmDialog, type ConfirmDialogProps, type ConfirmDialogTone } from "./ConfirmDialog";
export { Switch, SwitchField, type SwitchFieldProps, type SwitchProps, type SwitchSize } from "./Switch";
export { Select, type SelectOption, type SelectProps } from "./Select";
export {
  Field,
  Input,
  Label,
  NativeSelect,
  Textarea,
  TextField,
  type ControlSize,
  type FieldProps,
  type InputProps,
  type NativeSelectProps,
  type TextareaProps,
  type TextFieldProps,
} from "./TextField";
export {
  SlidingTabs,
  SlidingTabsContent,
  SlidingTabsContentSlot,
  type SlidingTabItem,
  type SlidingTabsContentProps,
  type SlidingTabsContentSlotProps,
  type SlidingTabsProps,
} from "./SlidingTabs";
export { Badge, badgeVariants, type BadgeProps, type BadgeVariant } from "./Badge";
export { Avatar, avatarInitials, type AvatarProps } from "./Avatar";
export { AgentAvatar, AgentAvatarChoice, type AgentAvatarChoiceProps, type AgentAvatarProps, type AvatarMotion } from "./AgentAvatar";
export {
  ALL_AVATAR_SILHOUETTES,
  AVATAR_COLOR_CHOICES,
  AVATAR_EXPRESSIONS,
  AVATAR_SILHOUETTES,
  AVATAR_STYLES,
  NAMED_AVATAR_SILHOUETTES,
  avatarCandidateSeeds,
  avatarColorKey,
  avatarExpressionKey,
  avatarSilhouetteKey,
  avatarStyleKey,
  avatarColorChoice,
  avatarDefaultSeed,
  avatarMoodIsBusy,
  avatarMoodPresentation,
  avatarProfile,
  avatarSeedForFace,
  avatarStyleForSeed,
  type AvatarColorChoice,
  type AvatarColorId,
  type AvatarExpressionId,
  type AvatarMood,
  type AvatarProfile,
  type AvatarSilhouetteId,
  type AvatarStyle,
} from "./agent-avatar";
export { ActionMenu, type ActionMenuItem, type ActionMenuProps } from "./ActionMenu";
export { ScrollArea, type ScrollAreaAxis, type ScrollAreaProps } from "./ScrollArea";
export {
  SettingsField,
  SettingsGroup,
  SettingsPanel,
  SettingsRow,
  type SettingsFieldProps,
  type SettingsGroupProps,
  type SettingsPanelProps,
  type SettingsRowProps,
} from "./SettingsPanel";
export {
  ToastProvider,
  Toaster,
  useToast,
  type ToastApi,
  type ToastOptions,
  type ToastProviderProps,
  type ToasterProps,
  type ToastType,
} from "./Toast";
export { cx, flag } from "./utils";
