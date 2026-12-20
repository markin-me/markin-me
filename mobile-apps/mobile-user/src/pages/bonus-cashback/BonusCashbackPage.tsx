import {
  useCallback,
  useMemo,
  useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import {
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';

import { readCachedCustomerPassport, type CustomerPassport } from '../../shared/api';
import { theme } from '../../shared/config/theme';
import { Screen } from '../../shared/ui/Screen';

import { AppText as Text } from '../../shared/ui';
function formatPercent(value: unknown) {
  const number = Number(value || 0);
  return Number.isFinite(number) ? Math.max(0, number).toLocaleString('ru-RU', { maximumFractionDigits: 1 }) : '0';
}

function getFavoriteRange(level: Record<string, unknown> | null) {
  const min = Number(level?.favorite_categories_min_bonus_percent || 0);
  const max = Number(level?.favorite_categories_max_bonus_percent || level?.favorite_categories_bonus_percent || 0);
  if (!(max > 0)) return 'Не настроено';
  return min > 0 && min !== max ? `${min}-${max}%` : `${max}%`;
}

function getCurrentLevel(passport: CustomerPassport | null) {
  const config = passport?.bonusConfig || null;
  const account = config?.account && typeof config.account === 'object' ? config.account : null;
  const levels = Array.isArray(config?.levels) ? config.levels : [];
  const levelId = Number(account?.level_id || account?.bonus_level_id || 0);
  return levels.find((level) => Number(level?.id || 0) === levelId) || levels[0] || null;
}

export function BonusCashbackPage() {
  const [passport, setPassport] = useState<CustomerPassport | null>(null);

  useFocusEffect(
    useCallback(() => {
      let isActive = true;
      void readCachedCustomerPassport().then((cached) => {
        if (isActive) setPassport(cached);
      });
      return () => {
        isActive = false;
      };
    }, []),
  );

  const level = useMemo(() => getCurrentLevel(passport), [passport]);
  const favoriteLimit = Math.max(0, Math.floor(Number(level?.favorite_categories_limit || 0)));
  const favoriteText = favoriteLimit > 0 ? `${favoriteLimit} кат. / +${getFavoriteRange(level)}` : 'Не настроено';

  return (
    <Screen>
      <ScrollView style={styles.root} contentContainerStyle={styles.content}>
        <View style={styles.topMetrics}>
          <View style={[styles.metricCard, styles.topMetricCard]}>
            <Text style={styles.metricLabel}>Кэшбек, %</Text>
            <Text style={styles.metricValue}>{formatPercent(level?.cashback_percent)}%</Text>
          </View>
          <View style={[styles.metricCard, styles.topMetricCard]}>
            <Text style={styles.metricLabel}>Списание, %</Text>
            <Text style={styles.metricValue}>{formatPercent(level?.redeem_percent)}%</Text>
          </View>
        </View>
        <View style={styles.metricCard}>
          <Text style={styles.metricLabel}>Доп % за рефералов</Text>
          <Text style={styles.metricValue}>+{formatPercent(level?.referral_bonus_percent)}%</Text>
        </View>
        <View style={styles.metricCard}>
          <Text style={styles.metricLabel}>Любимые категории</Text>
          <Text style={styles.metricValueSmall}>{favoriteText}</Text>
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: theme.spacing.lg,
  },
  metricCard: {
    backgroundColor: theme.colors.card,
    borderRadius: 20,
    marginBottom: theme.spacing.md,
    padding: theme.spacing.lg,
  },
  metricHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.spacing.sm,
    justifyContent: 'space-between',
  },
  metricLabel: {
    color: theme.colors.muted,
    fontSize: 14,
    fontWeight: '900',
  },
  metricValue: {
    color: theme.colors.text,
    fontSize: 30,
    fontWeight: '900',
    marginTop: theme.spacing.sm,
  },
  metricValueSmall: {
    color: theme.colors.text,
    fontSize: 18,
    fontWeight: '900',
    marginTop: theme.spacing.sm,
  },
  infoButton: {
    alignItems: 'center',
    backgroundColor: theme.colors.mutedBackground,
    borderRadius: 14,
    height: 28,
    justifyContent: 'center',
    width: 28,
  },
  infoButtonText: {
    color: theme.colors.muted,
    fontSize: 14,
    fontWeight: '900',
  },
  popover: {
    backgroundColor: theme.colors.mutedBackground,
    borderRadius: 14,
    marginTop: theme.spacing.md,
    padding: theme.spacing.md,
  },
  popoverText: {
    color: theme.colors.text,
    fontSize: 13,
    fontWeight: '800',
    marginBottom: 6,
  },
  root: {
    backgroundColor: theme.colors.mutedBackground,
    flex: 1,
  },
  topMetricCard: {
    flex: 1,
    marginBottom: 0,
  },
  topMetrics: {
    flexDirection: 'row',
    gap: theme.spacing.md,
    marginBottom: theme.spacing.md,
  },
});
