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
import type { IStepTone } from "@shared/types";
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

/** A step's icon is tinted by its kind (step-catalog.ts STEP_GROUPS): what it does in the tone of a
 * running step, a check in the tone of a pass, AI and test data neutral. */
export const STEP_TONE_CLASSES: Record<IStepTone, string> = {
  act: "text-run",
  check: "text-pass",
  ai: "text-foreground",
  data: "text-muted-foreground",
  other: "text-muted-foreground",
};
