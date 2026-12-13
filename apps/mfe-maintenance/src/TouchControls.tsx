import React, { useState } from 'react';
import {
  LayoutAnimation,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  UIManager,
  View,
} from 'react-native';
import { PropPulseTheme } from '@proppulse/shared';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

const C = PropPulseTheme.colors;
const R = PropPulseTheme.radii;

function animateNext() {
  LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
}

export interface DropdownOption<T extends string | null> {
  label: string;
  sublabel?: string;
  value: T;
}

export function TouchDropdown<T extends string | null>({
  label,
  value,
  options,
  onSelect,
}: {
  label: string;
  value: T;
  options: Array<DropdownOption<T>>;
  onSelect: (val: T) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = options.find((o) => o.value === value) ?? options[0];

  function toggle() {
    animateNext();
    setOpen((v) => !v);
  }

  return (
    <View style={styles.dropWrap}>
      <Text style={styles.inputLabel}>{label}</Text>
      <Pressable
        onPress={toggle}
        style={({ pressed }) => [
          styles.dropTrigger,
          open && styles.dropTriggerOpen,
          pressed && styles.pressedScale,
        ]}
      >
        <View style={styles.flex1}>
          <Text style={styles.dropValue} numberOfLines={1}>
            {selected?.label ?? 'Select...'}
          </Text>
          {selected?.sublabel ? (
            <Text style={styles.dropSub} numberOfLines={1}>
              {selected.sublabel}
            </Text>
          ) : null}
        </View>
        <Text style={styles.chevron}>{open ? '▴' : '▾'}</Text>
      </Pressable>

      {open ? (
        <View style={styles.dropMenu}>
          <ScrollView nestedScrollEnabled style={styles.dropScroll}>
            {options.map((opt, idx) => {
              const active = opt.value === value;
              return (
                <Pressable
                  key={`${String(opt.value)}-${idx}`}
                  onPress={() => {
                    animateNext();
                    onSelect(opt.value);
                    setOpen(false);
                  }}
                  style={({ pressed }) => [
                    styles.dropOption,
                    active && styles.dropOptionActive,
                    pressed && styles.pressedOpacity,
                  ]}
                >
                  <View style={styles.flex1}>
                    <Text style={[styles.dropOptionText, active && styles.dropOptionTextActive]}>
                      {opt.label}
                    </Text>
                    {opt.sublabel ? (
                      <Text style={styles.dropOptionSub}>{opt.sublabel}</Text>
                    ) : null}
                  </View>
                  {active ? <Text style={styles.check}>✓</Text> : null}
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
}

export function CollapsibleCard({
  title,
  summary,
  defaultOpen = true,
  children,
}: {
  eyebrow?: string;
  title: string;
  summary?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);

  function toggle() {
    animateNext();
    setOpen((v) => !v);
  }

  return (
    <View style={styles.card}>
      <Pressable
        onPress={toggle}
        style={({ pressed }) => [styles.cardHeader, pressed && styles.pressedOpacity]}
      >
        <View style={styles.flex1}>
          <Text style={styles.cardTitle}>{title}</Text>
          {!open && summary ? (
            <Text style={styles.summaryHint} numberOfLines={1}>
              {summary}
            </Text>
          ) : null}
        </View>
        <Text style={[styles.chevron, open && styles.chevronActive]}>{open ? '▴' : '▾'}</Text>
      </Pressable>

      {open ? <View style={styles.cardBody}>{children}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex1: { flex: 1 },
  dropWrap: { gap: 6 },
  inputLabel: { fontSize: 12, fontWeight: '600', color: C.textSecondary },
  dropTrigger: {
    minHeight: PropPulseTheme.touch.minHeight,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: C.bgInput,
    borderWidth: 1,
    borderColor: C.borderSubtle,
    borderBottomWidth: 1.5,
    borderBottomColor: C.borderDefault,
    borderRadius: R.control,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 10,
  },
  dropTriggerOpen: {
    borderColor: C.borderFocus,
    backgroundColor: C.bgSurface,
  },
  dropValue: { color: C.textPrimary, fontSize: 13, fontWeight: '600' },
  dropSub: { color: C.textMuted, fontSize: 11 },
  chevron: { color: C.textMuted, fontSize: 14, fontWeight: '700' },
  chevronActive: { color: C.accent },

  dropMenu: {
    backgroundColor: C.bgSurface,
    borderWidth: 1,
    borderColor: C.borderDefault,
    borderRadius: R.control,
    overflow: 'hidden',
    shadowColor: '#220C13',
    shadowOpacity: 0.08,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
  },
  dropScroll: { maxHeight: 220 },
  dropOption: {
    minHeight: 42,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: C.borderSubtle,
  },
  dropOptionActive: { backgroundColor: C.accentSubtle },
  dropOptionText: { color: C.textPrimary, fontSize: 13, fontWeight: '500' },
  dropOptionTextActive: { color: C.accent, fontWeight: '700' },
  dropOptionSub: { color: C.textMuted, fontSize: 11 },
  check: { color: C.accent, fontSize: 13, fontWeight: '800' },

  card: {
    backgroundColor: C.bgSurface,
    borderRadius: R.card,
    borderWidth: 1,
    borderColor: C.borderSubtle,
    paddingHorizontal: 18,
    paddingVertical: 14,
    gap: 10,
    shadowColor: '#220C13',
    shadowOpacity: 0.05,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  cardTitle: {
    fontFamily: Platform.OS === 'web' ? PropPulseTheme.typography.serifFamily : undefined,
    fontSize: 16,
    color: C.textPrimary,
    letterSpacing: -0.1,
  },
  summaryHint: { color: C.textMuted, fontSize: 12, marginTop: 1 },
  cardBody: { gap: 10, paddingTop: 6, borderTopWidth: 1, borderTopColor: C.borderSubtle },

  pressedScale: { transform: [{ scale: 0.985 }], opacity: 0.92 },
  pressedOpacity: { opacity: 0.78 },
});
