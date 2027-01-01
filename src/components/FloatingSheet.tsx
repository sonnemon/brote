import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useStrings } from '@/i18n';
import { colors } from '@/theme/tokens';

import { Icon } from './Icon';
import { T } from './T';

type Props = {
  visible: boolean;
  title: string;
  onClose: () => void;
  /** Algo a la izquierda del título, p. ej. una flecha para volver. */
  leading?: ReactNode;
  children: ReactNode;
};

/**
 * Tarjeta flotante abajo, con margen a los lados y del alto de su contenido. Para elegir una opción:
 * tocarla elige y cierra, así que no lleva botón de guardar.
 */
export function FloatingSheet({ visible, title, onClose, leading, children }: Props) {
  const s = useStrings();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable accessibilityLabel={s.common.done} style={styles.backdrop} onPress={onClose} />
      <KeyboardAvoidingView behavior="padding" style={styles.dock} pointerEvents="box-none">
        <Animated.View entering={FadeInDown.duration(220)} style={[styles.card, { marginBottom: Math.max(insets.bottom, 10) }]}>
          <View style={styles.header}>
            {leading}
            <T size={17} weight={600} style={styles.title}>
              {title}
            </T>
            <Pressable accessibilityRole="button" accessibilityLabel={s.common.done} hitSlop={10} onPress={onClose} style={styles.close}>
              <Icon name="close" size={14} color={colors.textSecondary} strokeWidth={2.4} />
            </Pressable>
          </View>
          {children}
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(4,3,14,0.6)' },
  dock: { flex: 1, justifyContent: 'flex-end', paddingHorizontal: 10 },
  card: {
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    borderRadius: 28,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: '#17132F',
    padding: 16,
    paddingTop: 14,
    gap: 14,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 32, paddingLeft: 4 },
  title: { flex: 1 },
  close: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(201,182,255,0.12)' },
});
