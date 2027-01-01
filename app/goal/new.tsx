import DateTimePicker from '@react-native-community/datetimepicker';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState, type ComponentType } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Chip } from '@/components/Chip';
import { ColorField } from '@/components/ColorPicker';
import { FloatingSheet } from '@/components/FloatingSheet';
import { GoalIcon } from '@/components/GoalIcon';
import { Icon } from '@/components/Icon';
import { IconButton } from '@/components/IconPicker';
import { InputRow, Row, Section } from '@/components/ListGroup';
import { NebulaBackground } from '@/components/NebulaBackground';
import { ReminderRow } from '@/components/ReminderRow';
import { T } from '@/components/T';
import { Toggle } from '@/components/Toggle';
import { RoundButton } from '@/components/ui';
import { UnitRow } from '@/components/UnitPicker';
import { WidePanel } from '@/components/WidePanel';
import { refreshGoalTemplates, useGoalTemplates } from '@/db/goalTemplates';
import { createGoal, useGoal } from '@/db/store';
import { draftToInput, kindPatch, presetPatch, validateDraft, type GoalDraft } from '@/lib/goalDraft';
import { DEFAULT_ICON, resolveIconKey, suggestIcons, withCurrent } from '@/lib/goalIcons';
import { templateToDraft, type GoalTemplateDef } from '@/lib/goalTemplates';
import type { GoalKind } from '@/lib/nesting';
import type { Frequency } from '@/lib/progress';
import { useStrings } from '@/i18n';
import { alpha, colors, fonts, readable } from '@/theme/tokens';

const DEFAULT_WEEKS = 12;
const KINDS: GoalKind[] = ['numeric', 'checklist', 'milestone', 'composite'];
const FREQUENCIES: Frequency[] = ['daily', 'weekly', 'free'];
/** Color de cada plantilla en la lista, por cómo se mide: ayuda a reconocerlas de un vistazo. */
const KIND_COLORS: Record<GoalKind, string> = {
  numeric: colors.mint,
  checklist: colors.cyan,
  milestone: colors.amber,
  composite: colors.pink,
};

type Patch = (patch: Partial<GoalDraft>) => void;
type RowsProps = { draft: GoalDraft; update: Patch };

/**
 * Lo que cada tipo de meta aporta a Configurar: sus filas en "Cómo se mide" (ninguna si se llena por dentro) y si
 * lleva frecuencia y recordatorio. Lo demás (lista, nombre, lo opcional, abrir el editor al crear) es igual para
 * todos: un tipo nuevo solo se agrega aquí, con su editor en el detalle y su cálculo de avance en nesting.
 */
const KIND_CONFIG: Record<GoalKind, { icon: string; Rows: ComponentType<RowsProps> | null; tracks: boolean }> = {
  numeric: { icon: 'trending-up', Rows: NumericRows, tracks: true },
  checklist: { icon: 'circle-check', Rows: null, tracks: true },
  milestone: { icon: 'flag', Rows: null, tracks: true },
  composite: { icon: 'sparkles', Rows: null, tracks: false },
};

function initialDraft(parentId: string | null): GoalDraft {
  return {
    kind: 'numeric',
    template: null,
    direction: 'up',
    unitId: '',
    startText: '0',
    targetText: '',
    parentId,
    itemsText: '',
    name: '',
    color: colors.lilac,
    icon: DEFAULT_ICON,
    iconAuto: true,
    hasProgress: false,
    presetFraction: null,
    currentText: '',
    hasDeadline: false,
    deadline: new Date(Date.now() + DEFAULT_WEEKS * 7 * 86_400_000),
    frequency: 'weekly',
    reminder: null,
  };
}

function NewGoalScreen() {
  const insets = useSafeAreaInsets();
  const s = useStrings();
  const { parent } = useLocalSearchParams<{ parent?: string }>();
  const parentGoal = useGoal(parent ?? '');
  const [step, setStep] = useState<'list' | 'config'>('list');
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState(() => initialDraft(parent ?? null));
  const [showError, setShowError] = useState(false);

  const update: Patch = (patch) => {
    setDraft((prev) => {
      const next = { ...prev, ...patch };
      // Mientras el usuario no elija uno, el icono sigue al nombre.
      if (next.iconAuto && 'name' in patch) next.icon = suggestIcons(next.name)[0];
      return next;
    });
    setShowError(false);
  };

  const error = validateDraft(draft);

  const chooseTemplate = (template: GoalTemplateDef) => {
    const patch = templateToDraft(template, query);
    if (patch.icon) patch.icon = resolveIconKey(patch.icon);
    update({ ...initialDraft(parent ?? null), ...patch });
    setStep('config');
  };

  const chooseCustom = () => {
    update({ ...initialDraft(parent ?? null), ...presetPatch('scratch'), unitId: '', name: query.trim() });
    setStep('config');
  };

  const goBack = () => {
    setShowError(false);
    if (step === 'list') router.back();
    else setStep('list');
  };

  // Regla de siempre: Crear abre el editor de la meta nueva. Si es una sub-meta, volver lleva a su meta principal.
  const create = () => {
    if (error) {
      setShowError(true);
      return;
    }
    const id = createGoal(draftToInput(draft));
    router.replace({ pathname: '/goal/[id]', params: { id, fresh: '1' } });
  };

  return (
    <View style={styles.screen}>
      <NebulaBackground variant={1} dim />
      <KeyboardAvoidingView behavior="padding" style={styles.flex}>
        <View style={[styles.nav, { paddingTop: insets.top + 8 }]}>
          <RoundButton icon={step === 'list' ? 'close' : 'back'} label={step === 'list' ? s.common.close : s.common.back} onPress={goBack} />
          <View style={styles.navTitle}>
            <T size={16} weight={600}>
              {step === 'list' ? s.newGoal.title : s.newGoal.configTitle}
            </T>
            {parentGoal && (
              <T size={11} color={parentGoal.color} numberOfLines={1}>
                {s.newGoal.subGoalOf(parentGoal.name)}
              </T>
            )}
          </View>
          {step === 'config' ? (
            <Pressable accessibilityRole="button" onPress={create} style={({ pressed }) => [styles.createButton, pressed && styles.pressed]}>
              <T size={15} weight={600} color={colors.onPrimary}>
                {s.newGoal.createShort}
              </T>
            </Pressable>
          ) : (
            <View style={styles.navSpacer} />
          )}
        </View>

        <ScrollView
          style={styles.flex}
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + (step === 'list' ? 96 : 32) }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {step === 'list' ? (
            <TemplateList query={query} onQuery={setQuery} onTemplate={chooseTemplate} onCustom={chooseCustom} />
          ) : (
            <Config draft={draft} update={update} parentName={parentGoal?.name ?? null} error={showError ? error : null} />
          )}
        </ScrollView>

        {step === 'list' && (
          <View style={[styles.floating, { bottom: Math.max(insets.bottom, 16) }]} pointerEvents="box-none">
            <Pressable accessibilityRole="button" onPress={chooseCustom} style={({ pressed }) => [styles.customButton, pressed && styles.pressed]}>
              <Icon name="plus" size={18} color={colors.onPrimary} strokeWidth={2.6} />
              <T size={15} weight={600} color={colors.onPrimary}>
                {s.newGoal.custom}
              </T>
            </Pressable>
          </View>
        )}
      </KeyboardAvoidingView>
    </View>
  );
}

/** Paso 1: escribir el nombre o elegir una meta lista. */
function TemplateList({
  query,
  onQuery,
  onTemplate,
  onCustom,
}: {
  query: string;
  onQuery: (query: string) => void;
  onTemplate: (template: GoalTemplateDef) => void;
  onCustom: () => void;
}) {
  const s = useStrings();
  const catalog = useGoalTemplates();
  // Pide la lista nueva en segundo plano; mientras tanto se ve la guardada o la que trae la app.
  useEffect(() => {
    void refreshGoalTemplates();
  }, []);
  const [picked, setPicked] = useState<string | null>(null);
  // Si la categoría elegida desaparece al llegar una lista nueva, se vuelve a la primera.
  const category = catalog.categories.find((item) => item.id === picked)?.id ?? catalog.categories[0]?.id;
  const typed = query.trim();
  const templates = catalog.templates.filter((template) => category !== undefined && template.categories.includes(category));

  return (
    <>
      <View style={styles.search}>
        <Icon name="sprout" size={16} color={colors.textTertiary} />
        <TextInput
          value={query}
          onChangeText={onQuery}
          onSubmitEditing={() => typed && onCustom()}
          placeholder={s.newGoal.searchPlaceholder}
          placeholderTextColor={colors.textTertiary}
          accessibilityLabel={s.newGoal.nameLabel}
          keyboardAppearance="dark"
          selectionColor={colors.lilac}
          returnKeyType="next"
          maxLength={40}
          style={styles.searchInput}
        />
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} keyboardShouldPersistTaps="handled">
        {catalog.categories.map((item) => (
          <Chip key={item.id} label={item.title} selected={category === item.id} onPress={() => setPicked(item.id)} />
        ))}
      </ScrollView>

      <Section>
        {typed !== '' && (
          <TemplateRow icon={suggestIcons(typed)[0]} color={colors.lilac} title={s.newGoal.createNamed(typed)} hint={s.newGoal.createNamedHint} onPress={onCustom} />
        )}
        {templates.map((template, i) => (
          <TemplateRow
            key={template.id}
            icon={template.icon ? resolveIconKey(template.icon) : suggestIcons(template.title)[0]}
            color={KIND_COLORS[template.kind]}
            title={template.title}
            hint={template.hint}
            onPress={() => onTemplate(template)}
            last={i === templates.length - 1}
          />
        ))}
      </Section>
    </>
  );
}

function TemplateRow({ icon, color, title, hint, onPress, last }: { icon: string; color: string; title: string; hint: string; onPress: () => void; last?: boolean }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.templateRow, !last && styles.separator, pressed && styles.rowPressed]}>
      <View style={[styles.templateIcon, { backgroundColor: alpha(color, 0.16) }]}>
        <GoalIcon name={icon} size={18} color={color} />
      </View>
      <View style={styles.flex}>
        <T size={15} numberOfLines={1}>
          {title}
        </T>
        <T size={12} color={colors.textSecondary} numberOfLines={1}>
          {hint}
        </T>
      </View>
      <Icon name="plus" size={18} color={colors.lilac} />
    </Pressable>
  );
}

/** Paso 2: una sola pantalla, igual para todos los tipos. Solo cambian las filas de "Cómo se mide". */
function Config({ draft, update, parentName, error }: RowsProps & { parentName: string | null; error: string | null }) {
  const s = useStrings();
  const now = new Date();
  const { Rows, tracks } = KIND_CONFIG[draft.kind];
  const suggestions = useMemo(() => withCurrent(suggestIcons(draft.name), draft.icon), [draft.name, draft.icon]);
  const [picking, setPicking] = useState(false);
  const nextFrequency = FREQUENCIES[(FREQUENCIES.indexOf(draft.frequency) + 1) % FREQUENCIES.length];

  return (
    <>
      <View style={styles.hero}>
        <IconButton value={draft.icon} color={draft.color} suggestions={suggestions} onChange={(icon) => update({ icon, iconAuto: false })} size={56} />
        <TextInput
          value={draft.name}
          onChangeText={(name) => update({ name })}
          placeholder={s.newGoal.namePlaceholder}
          placeholderTextColor={colors.textTertiary}
          accessibilityLabel={s.newGoal.nameLabel}
          keyboardAppearance="dark"
          selectionColor={colors.lilac}
          autoFocus={draft.name === ''}
          maxLength={40}
          style={styles.nameInput}
        />
      </View>
      {error && (
        <T size={13} color={colors.danger} accessibilityLiveRegion="polite">
          {error}
        </T>
      )}

      <View style={styles.block}>
        <T size={12} tracking={0.12} color={colors.textTertiary} style={styles.blockTitle}>
          {s.newGoal.measureSection.toUpperCase()}
        </T>
        <Section>
          <Row
            label={s.newGoal.measure}
            value={s.newGoal.kinds[draft.kind]}
            valueColor={colors.lilac}
            right={<Icon name="chevron" size={14} color={colors.textTertiary} />}
            onPress={() => setPicking(true)}
            last={!Rows}
          />
          {Rows && <Rows draft={draft} update={update} />}
        </Section>
        <T size={12} color={colors.textTertiary} style={styles.blockTitle}>
          {s.newGoal.kindHints[draft.kind]}
        </T>
      </View>

      <Section title={s.newGoal.optional.toUpperCase()}>
        <Row label={s.newGoal.deadline} right={<Toggle label={s.newGoal.deadline} value={draft.hasDeadline} onChange={(hasDeadline) => update({ hasDeadline })} />} />
        {draft.hasDeadline && (
          <Row
            label={s.edit.until}
            right={
              <DateTimePicker
                value={draft.deadline}
                mode="date"
                display="compact"
                themeVariant="dark"
                accentColor={colors.lilac}
                locale={s.locale}
                minimumDate={new Date(now.getTime() + 86_400_000)}
                onValueChange={(_, deadline) => update({ deadline })}
              />
            }
          />
        )}
        {tracks && <Row label={s.edit.frequency} value={s.frequency[draft.frequency]} onPress={() => update({ frequency: nextFrequency })} />}
        {tracks && <ReminderRow value={draft.reminder} frequency={draft.frequency} onChange={(reminder) => update({ reminder })} />}
        {parentName && <Row label={s.newGoal.parent} value={parentName} valueColor={colors.lilac} />}
        <Row
          label={s.newGoal.color}
          last
          right={<ColorField value={draft.color} icon={draft.icon} onChange={(color) => update({ color })} swatch={22} gap={10} />}
        />
      </Section>

      <KindSheet
        visible={picking}
        value={draft.kind}
        onClose={() => setPicking(false)}
        onChange={(kind) => {
          if (kind !== draft.kind) update(kindPatch(kind, draft));
          setPicking(false);
        }}
      />
    </>
  );
}

/** Tipos de meta en un bloque dentro de la tarjeta flotante: tocar uno lo elige y cierra. */
function KindSheet({ visible, value, onClose, onChange }: { visible: boolean; value: GoalKind; onClose: () => void; onChange: (kind: GoalKind) => void }) {
  const s = useStrings();
  return (
    <FloatingSheet visible={visible} title={s.newGoal.measure} onClose={onClose}>
      <View style={styles.kindGroup} accessibilityRole="radiogroup">
        {KINDS.map((kind, i) => {
          const selected = kind === value;
          return (
            <Pressable
              key={kind}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              onPress={() => onChange(kind)}
              style={({ pressed }) => [styles.kindRow, i < KINDS.length - 1 && styles.separator, pressed && styles.rowPressed]}
            >
              <View style={[styles.kindIcon, { backgroundColor: alpha(KIND_COLORS[kind], 0.16) }]}>
                <GoalIcon name={KIND_CONFIG[kind].icon} size={18} color={KIND_COLORS[kind]} />
              </View>
              <View style={styles.flex}>
                <T size={15} weight={600} color={selected ? colors.textStrong : colors.text}>
                  {s.newGoal.kinds[kind]}
                </T>
                <T size={12} color={colors.textSecondary}>
                  {s.newGoal.kindHints[kind]}
                </T>
              </View>
              <View style={[styles.kindCheck, selected && styles.kindCheckOn]}>
                {selected && <Icon name="check" size={12} color={colors.onPrimary} strokeWidth={3} />}
              </View>
            </Pressable>
          );
        })}
      </View>
    </FloatingSheet>
  );
}

/** Filas de una meta numérica: dirección, unidad, rango y lo que ya llevas. */
function NumericRows({ draft, update }: RowsProps) {
  const s = useStrings();
  const decimal = { keyboardType: 'decimal-pad' as const, returnKeyType: 'done' as const };
  return (
    <>
      <Row
        label={s.newGoal.direction}
        value={draft.direction === 'down' ? s.common.decreasingArrow : s.common.increasingArrow}
        valueColor={colors.lilac}
        onPress={() => update({ direction: draft.direction === 'down' ? 'up' : 'down' })}
      />
      <UnitRow label={s.newGoal.unit} value={draft.unitId} onChange={(unitId) => update({ unitId })} />
      <InputRow label={s.newGoal.startValue} value={draft.startText} onChangeText={(startText) => update({ startText })} placeholder="0" {...decimal} />
      <InputRow label={s.newGoal.target} value={draft.targetText} onChangeText={(targetText) => update({ targetText })} placeholder="0" {...decimal} />
      <InputRow
        label={s.newGoal.alreadyHave}
        value={draft.currentText}
        onChangeText={(currentText) => update({ currentText, hasProgress: currentText.trim() !== '', presetFraction: null })}
        placeholder={draft.startText || '0'}
        last
        {...decimal}
      />
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  nav: { ...readable, paddingHorizontal: 20, paddingBottom: 8, flexDirection: 'row', alignItems: 'center', gap: 8 },
  navTitle: { flex: 1, alignItems: 'center' },
  navSpacer: { width: 72 },
  createButton: { width: 72, height: 40, borderRadius: 20, backgroundColor: colors.lilac, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.7 },
  content: { ...readable, paddingHorizontal: 20, paddingTop: 8, gap: 16 },
  search: {
    height: 48,
    borderRadius: 24,
    paddingHorizontal: 16,
    backgroundColor: 'rgba(20,17,42,0.72)',
    borderWidth: 1,
    borderColor: 'rgba(201,182,255,0.14)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  searchInput: { flex: 1, height: 48, padding: 0, color: colors.text, fontFamily: fonts[400], fontSize: 15 },
  chips: { gap: 8 },
  templateRow: { minHeight: 58, paddingHorizontal: 14, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 12 },
  templateIcon: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  separator: { borderBottomWidth: 1, borderBottomColor: 'rgba(201,182,255,0.08)' },
  rowPressed: { backgroundColor: 'rgba(201,182,255,0.08)' },
  floating: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  customButton: {
    height: 48,
    paddingHorizontal: 22,
    borderRadius: 24,
    backgroundColor: colors.lilac,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  hero: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  nameInput: { flex: 1, minHeight: 48, padding: 0, color: colors.textStrong, fontFamily: fonts[600], fontSize: 22 },
  block: { gap: 8 },
  blockTitle: { paddingLeft: 4 },
  kindGroup: { borderRadius: 20, overflow: 'hidden', backgroundColor: 'rgba(201,182,255,0.05)' },
  kindRow: { minHeight: 64, paddingHorizontal: 14, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  kindIcon: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  kindCheck: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: 'rgba(201,182,255,0.3)', alignItems: 'center', justifyContent: 'center' },
  kindCheckOn: { borderWidth: 0, backgroundColor: colors.lilac },
});

/** En iPad se muestra como tarjeta centrada; en iPhone, a pantalla completa como siempre. */
export default function NewGoalScreenRoute() {
  return (
    <WidePanel>
      <NewGoalScreen />
    </WidePanel>
  );
}
