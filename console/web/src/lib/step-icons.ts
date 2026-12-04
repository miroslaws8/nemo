import {
  BookmarkIcon,
  BotIcon,
  CheckIcon,
  EyeIcon,
  EyeOffIcon,
  KeyboardIcon,
  LinkIcon,
  MenuIcon,
  MousePointerClickIcon,
  GlobeIcon,
  RepeatIcon,
  ShieldCheckIcon,
  SmartphoneIcon,
  SparklesIcon,
  SquareIcon,
  TextCursorInputIcon,
} from "@lucide/vue";
import type { Component } from "vue";

/** The icon of a step's keyword in the test builder (`SquareIcon` for one with none here). */
export const STEP_ICONS: Record<string, Component> = {
  goto: GlobeIcon,
  click: MousePointerClickIcon,
  fill: TextCursorInputIcon,
  press: KeyboardIcon,
  expect: CheckIcon,
  expect_visible: EyeIcon,
  expect_hidden: EyeOffIcon,
  expect_url: LinkIcon,
  expect_no_errors: ShieldCheckIcon,
  expect_fits_width: SmartphoneIcon,
  ai_check: SparklesIcon,
  agent: BotIcon,
  track: BookmarkIcon,
  repeat: RepeatIcon,
  open_menu_link: MenuIcon,
};

export function stepIcon(keyword: string | null): Component {
  return (keyword === null ? undefined : STEP_ICONS[keyword]) ?? SquareIcon;
}
