import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { useStrings } from '@/i18n';
import { createCustomUnit } from '@/db/store';
import { refreshUnitCatalog, useUnits } from '@/db/units';
import { CUSTOM_UNIT_MAX } from '@/lib/units';
import { colors, fonts } from '@/theme/tokens';

import { Chip } from './Chip';
import { FloatingSheet } from './FloatingSheet';
import { Icon } from './Icon';
import { Row } from './ListGroup';
import { T } from './T';

type Props = {
  label: string;
  /** Id de la unidad elegida; '' si aún no hay. */
  value: string;
  onChange: (unitId: string) => void;
  last?: boolean;
};

/** Fila "Unidad · kg ›": abre un modal pequeño con las unidades como badges. */
export function UnitRow({ label, value, onChange, last }: Props) {
  const s = useStrings();
  const { catalog, custom } = useUnits();
  const [open, setOpen] = useState(false);
  const current = catalog.units.find((unit) => unit.id === value)?.symbol ?? custom.find((unit) => unit.id === value)?.name;
  return (
    <>
      <Row
        label={label}
        value={current ?? s.units.none}
        valueColor={current ? colors.lilac : colors.textTertiary}
        right={<Icon name="chevron" size={14} color={colors.textTertiary} />}
        onPress={() => {
          setOpen(true);
          void refreshUnitCatalog();
        }}
        last={last}
      />
      <UnitModal
        visible={open}
        value={value}
        onClose={() => setOpen(false)}
        onChange={(unitId) => {
          onChange(unitId);
          setOpen(false);
        }}
      />
    </>
  );
}

/**
 * Las unidades propias primero, luego las del catálogo (agrupadas por espacio, sin títulos) y al final
 * "+ Crear". "Crear" cambia el mismo
 * modal a un campo para el nombre: así no se apilan dos modales.
 */
function UnitModal({ visible, value, onClose, onChange }: { visible: boolean; value: string; onClose: () => void; onChange: (unitId: string) => void }) {
  const s = useStrings();
  const { catalog, custom } = useUnits();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const clean = name.trim().replace(/\s+/g, ' ');

  const close = () => {
    setCreating(false);
    setName('');
    onClose();
  };
  const pick = (unitId: string) => {
    setCreating(false);
    setName('');
    onChange(unitId);
  };
  const save = () => {
    if (clean) pick(createCustomUnit(clean));
  };

  const groups = catalog.groups
    .map((group) => catalog.units.filter((unit) => unit.group === group.id && unit.selectable))
    .filter((units) => units.length > 0);

  return (
    <FloatingSheet
      visible={visible}
      title={creating ? s.units.newTitle : s.units.title}
      onClose={close}
      leading={
        creating ? (
          <Pressable accessibilityRole="button" accessibilityLabel={s.common.cancel} hitSlop={12} onPress={() => setCreating(false)}>
            <Icon name="back" size={18} color={colors.lilac} />
          </Pressable>
        ) : null
      }
    >
      {creating ? (
        <View style={styles.create}>
          <TextInput
            accessibilityLabel={s.units.nameLabel}
            value={name}
            onChangeText={setName}
            placeholder={s.units.namePlaceholder}
            placeholderTextColor={colors.textTertiary}
            selectionColor={colors.lilac}
            keyboardAppearance="dark"
            autoFocus
            autoCapitalize="none"
            maxLength={CUSTOM_UNIT_MAX}
            returnKeyType="done"
            onSubmitEditing={save}
            style={styles.input}
          />
          <T size={13} color={colors.textSecondary} style={styles.preview}>
            {s.units.preview(clean || '…')}
          </T>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: !clean }}
            disabled={!clean}
            onPress={save}
            style={({ pressed }) => [styles.saveButton, !clean && styles.disabled, pressed && styles.pressed]}
          >
            <T size={16} weight={600} color={colors.onPrimary}>
              {s.units.save}
            </T>
          </Pressable>
        </View>
      ) : (
        <View style={styles.badges}>
          {custom.map((unit, i) => (
            <Chip
              key={unit.id}
              label={unit.name}
              check
              selected={unit.id === value}
              onPress={() => pick(unit.id)}
              style={i === custom.length - 1 && styles.groupEnd}
            />
          ))}
          {groups.map((units) =>
            units.map((unit, i) => (
              <Chip
                key={unit.id}
                label={unit.symbol}
                accessibilityLabel={unit.name}
                check
                selected={unit.id === value}
                onPress={() => pick(unit.id)}
                style={i === units.length - 1 && styles.groupEnd}
              />
            )),
          )}
          <Chip label={`+ ${s.units.create}`} dashed onPress={() => setCreating(true)} />
        </View>
      )}
    </FloatingSheet>
  );
}

const styles = StyleSheet.create({
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 2, paddingBottom: 4 },
  /** Un poco más de aire tras el último de cada grupo, para que se lean juntos sin títulos. */
  groupEnd: { marginRight: 10 },
  create: { gap: 12 },
  preview: { paddingHorizontal: 4 },
  input: {
    height: 50,
    paddingHorizontal: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: 'rgba(20,17,42,0.72)',
    color: colors.textStrong,
    fontFamily: fonts[500],
    fontSize: 16,
  },
  saveButton: { height: 50, borderRadius: 25, backgroundColor: colors.lilac, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.7 },
});
