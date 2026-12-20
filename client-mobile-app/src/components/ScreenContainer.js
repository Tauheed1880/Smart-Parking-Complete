import React from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { COLORS, COMMON_STYLES } from '../theme/theme';

/**
 * Wraps each screen in SafeAreaView + KeyboardAvoidingView + optional ScrollView
 * so layouts adapt cleanly across all iOS and Android screen sizes and notches.
 */
export default function ScreenContainer({
  children,
  scrollable = true,
  edges = ['left', 'right', 'bottom'],
  style,
  contentContainerStyle,
}) {
  const innerContent = scrollable ? (
    <ScrollView
      contentContainerStyle={[COMMON_STYLES.screenContent, styles.scrollGrow, contentContainerStyle]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      {children}
    </ScrollView>
  ) : (
    <View style={[styles.flex, COMMON_STYLES.screenContent, contentContainerStyle]}>
      {children}
    </View>
  );

  return (
    <SafeAreaView style={[COMMON_STYLES.safeArea, style]} edges={edges}>
      <StatusBar barStyle="dark-content" backgroundColor={COLORS.background} />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        {innerContent}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  scrollGrow: {
    flexGrow: 1,
  },
});
