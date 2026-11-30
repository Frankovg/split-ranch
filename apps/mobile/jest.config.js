/**
 * Component tests (React Native Testing Library on jest-expo): `src/**\/*.test.tsx`.
 * Pure TS unit tests (`*.test.ts`) stay on vitest (vitest.config.mts), which runs in Node.
 */
module.exports = {
  preset: 'jest-expo',
  testMatch: ['<rootDir>/src/**/*.test.tsx'],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
    // Its `react-native` export condition points to an .mjs build jest-expo does not
    // transform; the CommonJS build renders the same icons.
    // (Node's own resolution uses the `require` condition: the CommonJS file.)
    '^lucide-react-native$': require.resolve('lucide-react-native'),
  },
  // Expo's pattern for pnpm, plus the RN packages this app ships untranspiled.
  transformIgnorePatterns: [
    'node_modules/(?!(.pnpm|(jest-)?react-native|@react-native(-community)?|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|@sentry/react-native|native-base|react-native-svg|nativewind|react-native-css-interop|lucide-react-native|@rn-primitives/.*|sonner-native))',
  ],
};
