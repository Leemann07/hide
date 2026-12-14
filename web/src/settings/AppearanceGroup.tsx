import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { Actions } from "../actions";
import { Button } from "../components/ui/button";
import { ColorPicker } from "../components/ui/color-picker";
import { Input } from "../components/ui/input";
import { RadioGroup, RadioGroupItem } from "../components/ui/radio-group";
import { Slider } from "../components/ui/slider";
import { Switch } from "../components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "../components/ui/toggle-group";
import { Hint } from "../components/ui/tooltip";
import { Group, Note, Row, Value } from "../components/settings-rows";
import { ACCENT_STORED_HEX, BG_PRESET_HEX, FG_PRESET_HEX } from "../generated/accents";
import {
  BG_PRESET_CHOICES,
  BODY_FONT_CHOICES,
  FG_PRESET_CHOICES,
  LINE_HEIGHT_DEFAULT,
  LINE_HEIGHT_MAX,
  LINE_HEIGHT_MIN,
  LINE_HEIGHT_STEP,
  TEXT_TONE_MAX,
  TEXT_TONE_MIN,
  bgPresetNameOf,
  computedCssHex,
  parseColorCode,
  contrastRatio,
  textToneOf,
  withTextTone,
  fgPresetNameOf,
  hasCustomAppearanceOverride,
  resetCustomAppearance,
  setCustomBackground,
  setCustomBodyFont,
  setCustomForeground,
  setCustomLineHeight,
  usableBodyFont,
  useCustomAppearance,
  type BgPresetId,
  type FgPresetId,
} from "../customAppearance";
import { useInterfaceTranslation } from "../i18n/client";
import { INTERFACE_LANGUAGES, LANGUAGE_NAMES, isInterfaceLanguage } from "../i18n/locale";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../components/ui/select";
import { ACCENT_CHOICES, FONT_SIZE_BASE, FONT_SIZE_MAX, FONT_SIZE_MIN, TERMINAL_FONT_SIZE_BASE, TERMINAL_FONT_SIZE_MAX, TERMINAL_FONT_FAMILY_MAX_CHARS, TERMINAL_FONT_SIZE_MIN, usableAccent, usableFontSize, usableTerminalFontFamily, usableTerminalFontSize } from "../settings";
import { fontInstalled } from "../terminalFonts";
import { commandLabel } from "../shortcutLabels";
import { useShellStore } from "../store";
import { COLOR_THEMES, THEME_CHOICES, accentNameOf, readColorTheme, readTheme, type AccentName, type ThemeChoice } from "../theme";
import { coreErrorText } from "../coreError";
import { useErrorSince } from "../errorSince";
import { composingKey } from "../keys";

/** The displayed choice always comes from the core, never an optimistic edit. */
function LanguageRow({ actions }: { actions: Actions }) {
  const { t } = useInterfaceTranslation();
  const choice = useShellStore((state) => state.rest?.ui_state?.interface_language ?? null);
  const connected = useShellStore((state) => state.connection === "live");
  const [changedAt, setChangedAt] = useState<number | null>(null);
  const error = useErrorSince(changedAt, ["interface_language."]);
  return (
    <Row label={t("common.language")} data-appearance-row="language" detail={error ? <Note tone="error" data-core-error={error.kind}>{coreErrorText(error, t, "coreError.settings.notSaved")}</Note> : null}>
      <Select
        value={choice ?? "system"}
        disabled={!connected}
        onValueChange={(value) => {
          if (value !== "system" && !isInterfaceLanguage(value)) throw new Error("invalid_interface_language");
          const language = value === "system" ? null : value;
          if (language === choice) return;
          setChangedAt(Date.now());
          actions.setInterfaceLanguage(language);
        }}
      >
        <SelectTrigger aria-label={t("common.language")} data-interface-language={choice ?? "system"}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="system" data-language-option="system">
            {t("common.systemLanguage")}
          </SelectItem>
          {INTERFACE_LANGUAGES.map((language) => (
            <SelectItem key={language} value={language} data-language-option={language}>
              {LANGUAGE_NAMES[language]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Row>
  );
}

/** The swatch beside each color theme: its brand color, the same in Light and Dark (hide-color-theme D-15). */
const COLOR_THEME_SWATCH = { hide: "bg-swatch-hide", neutral: "bg-swatch-neutral" } as const;

/**
 * One text size slider: the value moves under the thumb while it drags and is
 * sent to the core once, on release.
 */
function TextSizeRow({ label, sliderLabel, row, marker, size, min, max, detail, onCommit }: {
  label: string;
  sliderLabel: string;
  row: string;
  /** The slider's own data attribute, the handle tests and other screens find it by. */
  marker: "data-font-size" | "data-terminal-font-size";
  size: number;
  min: number;
  max: number;
  detail?: ReactNode;
  onCommit: (size: number) => void;
}) {
  const { t } = useInterfaceTranslation();
  const [draft, setDraft] = useState(size);
  useEffect(() => setDraft(size), [size]);
  return (
    <Row label={label} data-appearance-row={row} detail={detail}>
      <Slider
        min={min}
        max={max}
        step={1}
        value={[draft]}
        aria-label={sliderLabel}
        {...{ [marker]: "true" }}
        className="w-(--size-settings-control-w)"
        onValueChange={([next]) => next !== undefined && setDraft(next)}
        onValueCommit={([next]) => next !== undefined && next !== size && onCommit(next)}
      />
      <Value>{t("settings.fontPoints", { size: draft })}</Value>
    </Row>
  );
}

/**
 * The installed font terminals draw in, by name: it is sent when the field
 * is left or Enter is pressed, and Escape puts the stored name back. A name
 * this machine does not have says so, since the terminals then draw in the
 * default font; otherwise the note says icons are fitted to the chosen font.
 */
function TerminalFontRow({ actions, onCommit }: { actions: Actions; onCommit: () => void }) {
  const { t } = useInterfaceTranslation();
  const stored = useShellStore((s) => usableTerminalFontFamily(s.rest?.ui_state?.terminal_font_family));
  const connected = useShellStore((s) => s.connection === "live");
  const [draft, setDraft] = useState(stored);
  useEffect(() => setDraft(stored), [stored]);
  const missing = useMemo(() => stored !== "" && !fontInstalled(stored), [stored]);
  const commit = () => {
    const family = draft.trim();
    if (family === stored) {
      setDraft(stored);
      return;
    }
    onCommit();
    actions.setTerminalFontFamily(family);
  };
  return (
    <Row
      label={t("settings.terminalFont")}
      data-appearance-row="terminal-font"
      detail={missing
        ? <Note tone="warn" data-terminal-font-missing="true">{t("settings.terminalFontMissing")}</Note>
        : <Note>{t("settings.terminalFontDescription")}</Note>}
    >
      <Input
        mono
        value={draft}
        disabled={!connected}
        maxLength={TERMINAL_FONT_FAMILY_MAX_CHARS}
        spellCheck={false}
        placeholder={t("settings.terminalFontDefault")}
        aria-label={t("settings.terminalFont")}
        className="w-(--size-settings-control-w)"
        data-terminal-font="true"
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !composingKey(event)) commit();
          if (event.key === "Escape") setDraft(stored);
        }}
      />
    </Row>
  );
}

function ColorCodeField({ value, label, data, onCommit }: {
  value: string;
  label: string;
  data: string;
  onCommit: (hex: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    const hex = parseColorCode(draft);
    if (hex && hex !== value) onCommit(hex);
    else setDraft(value);
  };
  return (
    <Input
      mono
      value={draft}
      maxLength={7}
      spellCheck={false}
      aria-label={label}
      className="w-(--size-number-field-w)"
      {...{ [data]: "true" }}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !composingKey(event)) commit();
        if (event.key === "Escape") setDraft(value);
      }}
    />
  );
}

/** Local reading & color overrides: body font, line-height slider, background/text presets + pickers + reset. */
function CustomReadingRows() {
  const { t } = useInterfaceTranslation();
  const custom = useCustomAppearance();
  const [lineDraft, setLineDraft] = useState(custom.lineHeight);
  useEffect(() => setLineDraft(custom.lineHeight), [custom.lineHeight]);
  const chosenBg = bgPresetNameOf(custom.backgroundHex);
  const chosenFg = fgPresetNameOf(custom.foregroundHex);
  const bgPickerValue = custom.backgroundHex ?? computedCssHex("--background", BG_PRESET_HEX["warm-charcoal"]);
  const fgPickerValue = custom.foregroundHex ?? computedCssHex("--foreground", FG_PRESET_HEX["soft-cream"]);
  const hasOverride = hasCustomAppearanceOverride(custom);
  const tone = textToneOf(fgPickerValue);
  const [toneDraft, setToneDraft] = useState(tone);
  const [toneField, setToneField] = useState(String(tone));
  useEffect(() => {
    setToneDraft(tone);
    setToneField(String(tone));
  }, [tone]);
  const commitTone = (next: number) => {
    const clamped = Math.min(TEXT_TONE_MAX, Math.max(TEXT_TONE_MIN, Math.round(next)));
    setToneDraft(clamped);
    setToneField(String(clamped));
    if (clamped !== tone) setCustomForeground(withTextTone(fgPickerValue, clamped));
  };
  const commitToneField = () => {
    const parsed = Number(toneField);
    if (toneField.trim() === "" || !Number.isFinite(parsed)) setToneField(String(toneDraft));
    else commitTone(parsed);
  };
  const toneContrast = contrastRatio(withTextTone(fgPickerValue, toneDraft), bgPickerValue);
  return (
    <>
      <Row label={t("settings.bodyFont")} data-appearance-row="body-font">
        <Select
          value={custom.bodyFont}
          onValueChange={(value) => setCustomBodyFont(usableBodyFont(value))}
        >
          <SelectTrigger aria-label={t("settings.bodyFont")} data-body-font={custom.bodyFont} className="w-(--size-settings-control-w)">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {BODY_FONT_CHOICES.map((fontId) => (
              <SelectItem key={fontId} value={fontId} data-body-font-option={fontId}>
                {t(`settings.bodyFont.${fontId}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Row>
      <Row
        label={t("settings.lineHeight")}
        data-appearance-row="line-height"
        detail={custom.lineHeight !== LINE_HEIGHT_DEFAULT ? (
          <Button variant="text" size="inline" onClick={() => setCustomLineHeight(LINE_HEIGHT_DEFAULT)} data-line-height-reset="true">
            {t("settings.customAppearanceReset")}
          </Button>
        ) : undefined}
      >
        <Slider
          min={LINE_HEIGHT_MIN}
          max={LINE_HEIGHT_MAX}
          step={LINE_HEIGHT_STEP}
          value={[lineDraft]}
          aria-label={t("settings.lineHeightAria")}
          data-line-height="true"
          className="w-(--size-settings-control-w)"
          onValueChange={([next]) => next !== undefined && setLineDraft(next)}
          onValueCommit={([next]) => next !== undefined && setCustomLineHeight(next)}
        />
        <Value>{lineDraft.toFixed(2)}</Value>
      </Row>
      <Row label={t("settings.backgroundColor")} data-appearance-row="background-color">
        <div className="flex items-center gap-sm">
          <RadioGroup
            aria-label={t("settings.backgroundColor")}
            value={chosenBg ?? ""}
            className="flex items-center gap-xs"
            onValueChange={(name) => setCustomBackground(BG_PRESET_HEX[name as BgPresetId])}
          >
            {BG_PRESET_CHOICES.map((choice) => (
              <Hint key={choice.id} label={t("settings.colorPresetName", { group: t("settings.backgroundColor"), name: t(`settings.backgroundColor.${choice.id}`) })}>
                <RadioGroupItem
                  value={choice.id}
                  data-bg-preset={choice.id}
                  className={`border-0 ${choice.swatch} ring-1 ring-border data-[state=checked]:ring-2 data-[state=checked]:ring-foreground [&_svg]:hidden`}
                />
              </Hint>
            ))}
          </RadioGroup>
          <ColorPicker
            aria-label={t("settings.backgroundColorPicker")}
            data-bg-color-picker="true"
            value={bgPickerValue}
            onChange={(event) => setCustomBackground(event.target.value)}
          />
          <ColorCodeField value={bgPickerValue} label={t("settings.backgroundColorCode")} data="data-bg-color-code" onCommit={setCustomBackground} />
          {custom.backgroundHex ? (
            <Button variant="ghost" size="sm" onClick={() => setCustomBackground(null)} data-bg-color-reset="true">
              {t("settings.customAppearanceReset")}
            </Button>
          ) : null}
        </div>
      </Row>
      <Row
        label={t("settings.textColor")}
        data-appearance-row="text-color"
        detail={<Note>{t("settings.customAppearanceNote")}</Note>}
      >
        <div className="flex items-center gap-sm">
          <RadioGroup
            aria-label={t("settings.textColor")}
            value={chosenFg ?? ""}
            className="flex items-center gap-xs"
            onValueChange={(name) => setCustomForeground(FG_PRESET_HEX[name as FgPresetId])}
          >
            {FG_PRESET_CHOICES.map((choice) => (
              <Hint key={choice.id} label={t("settings.colorPresetName", { group: t("settings.textColor"), name: t(`settings.textColor.${choice.id}`) })}>
                <RadioGroupItem
                  value={choice.id}
                  data-fg-preset={choice.id}
                  className={`border-0 ${choice.swatch} ring-1 ring-border data-[state=checked]:ring-2 data-[state=checked]:ring-foreground [&_svg]:hidden`}
                />
              </Hint>
            ))}
          </RadioGroup>
          <ColorPicker
            aria-label={t("settings.textColorPicker")}
            data-fg-color-picker="true"
            value={fgPickerValue}
            onChange={(event) => setCustomForeground(event.target.value)}
          />
          <ColorCodeField value={fgPickerValue} label={t("settings.textColorCode")} data="data-fg-color-code" onCommit={setCustomForeground} />
          {custom.foregroundHex ? (
            <Button variant="ghost" size="sm" onClick={() => setCustomForeground(null)} data-fg-color-reset="true">
              {t("settings.customAppearanceReset")}
            </Button>
          ) : null}
          {hasOverride ? (
            <Button variant="outline" size="sm" onClick={() => resetCustomAppearance()} data-custom-appearance-reset-all="true">
              {t("settings.customAppearanceReset")}
            </Button>
          ) : null}
        </div>
      </Row>
      <Row
        label={t("settings.textTone")}
        data-appearance-row="text-tone"
        detail={<Note data-text-tone-contrast={toneContrast.toFixed(1)}>{t("settings.textToneDetail", { ratio: toneContrast.toFixed(1) })}</Note>}
      >
        <Slider
          min={TEXT_TONE_MIN}
          max={TEXT_TONE_MAX}
          step={1}
          value={[toneDraft]}
          aria-label={t("settings.textToneAria")}
          data-text-tone="true"
          className="w-(--size-settings-control-w)"
          onValueChange={([next]) => {
            if (next === undefined) return;
            setToneDraft(next);
            setToneField(String(next));
          }}
          onValueCommit={([next]) => next !== undefined && commitTone(next)}
        />
        <Input
          mono
          type="number"
          inputMode="numeric"
          min={TEXT_TONE_MIN}
          max={TEXT_TONE_MAX}
          step={1}
          value={toneField}
          aria-label={t("settings.textToneField")}
          className="w-(--size-number-field-w)"
          data-text-tone-field="true"
          onChange={(event) => setToneField(event.target.value)}
          onBlur={commitToneField}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !composingKey(event)) commitToneField();
            if (event.key === "Escape") setToneField(String(toneDraft));
          }}
        />
      </Row>
    </>
  );
}

/**
 * Language, color theme, mode, accent, interface text and terminal text, one
 * group (PRD settings-cleanup B2; hide-color-theme B1).
 */
export function AppearanceGroup({ actions }: { actions: Actions }) {
  const { t } = useInterfaceTranslation();
  const accent = useShellStore((s) => usableAccent(s.rest?.ui_state?.accent_hex));
  const theme = useShellStore((s) => readTheme(s.rest?.ui_state?.theme).choice);
  const colorTheme = useShellStore((s) => readColorTheme(s.rest?.ui_state?.color_theme).choice);
  const connected = useShellStore((s) => s.connection === "live");
  const railCounts = useShellStore((s) => s.rest?.ui_state?.rail_counts_shown ?? true);
  const fontSize = useShellStore((s) => usableFontSize(s.rest?.ui_state?.font_size)) ?? FONT_SIZE_BASE;
  const terminalFontSize = useShellStore((s) => usableTerminalFontSize(s.rest?.ui_state?.terminal_font_size)) ?? TERMINAL_FONT_SIZE_BASE;
  const textLarger = useShellStore((s) => commandLabel("text_larger", s.rest?.ui_state));
  const textSmaller = useShellStore((s) => commandLabel("text_smaller", s.rest?.ui_state));
  const [changedAt, setChangedAt] = useState<number | null>(null);
  const error = useErrorSince(changedAt, ["ui_state."]);
  const chosenAccent = accentNameOf(accent);
  return (
    <Group title={t("settings.appearance")} data-settings-group="appearance">
      <LanguageRow actions={actions} />
      <Row label={t("settings.colorTheme")} data-appearance-row="color-theme">
        <ToggleGroup
          type="single"
          value={colorTheme}
          aria-label={t("settings.colorTheme")}
          data-color-theme-choice={colorTheme}
          // A choice made while the socket reconnects would be dropped; wait for it, as Language does.
          disabled={!connected}
          onValueChange={(value) => {
            // A second press on the chosen item would clear it; a color theme is always chosen.
            if (!value || value === colorTheme) return;
            const choice = COLOR_THEMES.find((name) => name === value);
            if (!choice) throw new Error(`unknown color theme ${value}`);
            setChangedAt(Date.now());
            actions.setColorTheme(choice);
          }}
        >
          {COLOR_THEMES.map((choice) => (
            <ToggleGroupItem key={choice} value={choice} aria-label={t(`settings.colorTheme.${choice}`)} data-color-theme-option={choice}>
              <span aria-hidden="true" className={`size-(--size-icon-sm) rounded-xs ring-1 ring-border ${COLOR_THEME_SWATCH[choice]}`} />
              {t(`settings.colorTheme.${choice}`)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Row>
      <Row label={t("settings.theme")} data-appearance-row="mode">
        <ToggleGroup
          type="single"
          value={theme}
          aria-label={t("settings.theme")}
          data-theme-choice={theme}
          onValueChange={(value) => {
            // A second press on the chosen item would clear it; a theme is always chosen.
            if (!value || value === theme) return;
            setChangedAt(Date.now());
            actions.setTheme(value as ThemeChoice);
          }}
        >
          {THEME_CHOICES.map((choice) => (
            <ToggleGroupItem key={choice.id} value={choice.id} aria-label={t(`settings.theme.${choice.id}`)} data-theme-option={choice.id}>
              {t(`settings.theme.${choice.id}`)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Row>
      <Row label={t("settings.accent")} data-appearance-row="accent" detail={error ? <Note tone="error" data-appearance-error="true" data-core-error={error.kind}>{coreErrorText(error, t, "coreError.settings.notSaved")}</Note> : null}>
        <RadioGroup
          aria-label={t("settings.accent")}
          value={chosenAccent ?? ""}
          className="flex items-center gap-sm"
          onValueChange={(name) => {
            const hex = ACCENT_STORED_HEX[name as AccentName];
            setChangedAt(Date.now());
            actions.setAccent(hex.toUpperCase());
          }}
        >
          {ACCENT_CHOICES.map((choice) => (
            <Hint key={choice.id} label={t("settings.accentName", { name: t(`settings.accent.${choice.id}`) })}>
              <RadioGroupItem
                value={choice.id}
                data-accent={choice.id}
                className={`border-0 ${choice.swatch} ring-1 ring-border data-[state=checked]:ring-2 data-[state=checked]:ring-foreground [&_svg]:hidden`}
              />
            </Hint>
          ))}
        </RadioGroup>
      </Row>
      <CustomReadingRows />
      <TextSizeRow
        label={t("settings.interfaceText")}
        sliderLabel={t("settings.interfaceFontSize")}
        row="interface-text"
        marker="data-font-size"
        size={fontSize}
        min={FONT_SIZE_MIN}
        max={FONT_SIZE_MAX}
        onCommit={(size) => {
          setChangedAt(Date.now());
          actions.setFontSize(size);
        }}
      />
      <TextSizeRow
        label={t("settings.terminalText")}
        sliderLabel={t("settings.terminalFontSize")}
        row="terminal-text"
        marker="data-terminal-font-size"
        size={terminalFontSize}
        min={TERMINAL_FONT_SIZE_MIN}
        max={TERMINAL_FONT_SIZE_MAX}
        detail={<Note>{t("settings.terminalTextDescription", { larger: textLarger, smaller: textSmaller })}</Note>}
        onCommit={(size) => {
          setChangedAt(Date.now());
          actions.setTerminalFontSize(size);
        }}
      />
      <TerminalFontRow actions={actions} onCommit={() => setChangedAt(Date.now())} />
      <Row label={t("settings.railCounts")} data-appearance-row="rail-counts" detail={<Note>{t("settings.railCountsDetail")}</Note>}>
        <Switch aria-label={t("settings.railCounts")} checked={railCounts} disabled={!connected} onCheckedChange={actions.setRailCounts} data-rail-counts="true" />
      </Row>
    </Group>
  );
}
