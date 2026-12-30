import js from '@eslint/js'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import jsxA11y from 'eslint-plugin-jsx-a11y'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['dist', 'node_modules', 'coverage', '.vercel/**', 'test-results/**', 'playwright-report/**', '.claude/worktrees/**'] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
      'jsx-a11y': jsxA11y,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': 'off',
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'warn',
      // jsx-a11y: start conservative so we do not break the existing build.
      // High-signal rules only — noisy rules are disabled by default.
      'jsx-a11y/alt-text': 'warn',
      'jsx-a11y/anchor-has-content': 'warn',
      'jsx-a11y/anchor-is-valid': 'warn',
      'jsx-a11y/aria-activedescendant-has-tabindex': 'warn',
      'jsx-a11y/aria-props': 'warn',
      'jsx-a11y/aria-proptypes': 'warn',
      'jsx-a11y/aria-role': 'warn',
      'jsx-a11y/aria-unsupported-elements': 'warn',
      'jsx-a11y/role-has-required-aria-props': 'warn',
      'jsx-a11y/role-supports-aria-props': 'warn',
      'jsx-a11y/tabindex-no-positive': 'warn',
      // Intentionally OFF globally (project uses motion.button + custom gestures);
      // enabled below on migrated card and dialog component files:
      //   no-static-element-interactions, click-events-have-key-events,
      //   no-noninteractive-element-interactions, label-has-associated-control
    },
  },
  {
    files: [
      'src/components/ui/card.tsx',
      'src/components/VenueCard.tsx',
      'src/components/MySpotsFeed.tsx',
      'src/components/Favorites.tsx',
      'src/components/RecommendationCard.tsx',
      'src/components/PromotedVenueCard.tsx',
      'src/components/VenueCompareSheet.tsx',
      'src/components/GuestCRM.tsx',
      'src/components/ai-concierge/SessionHistoryPage.tsx',
      'src/components/PulseMediaCarousel.tsx',
      'src/components/GlobalSearch.tsx',
      'src/components/TipSheet.tsx',
      'src/components/ShareableVenueCard.tsx',
      'src/components/MilestoneAnimation.tsx',
      'src/components/StreakBadge.tsx',
    ],
    rules: {
      'jsx-a11y/click-events-have-key-events': 'warn',
      'jsx-a11y/no-static-element-interactions': 'warn',
    },
  },
)
