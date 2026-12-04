import { beforeAll, describe, expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import i18n from '@/i18n';
import { ChartPartView } from './ChartPart';
import chartFixture from './fixtures/chart.json';
import { chartPartSchema } from './parts';

// The real hook reads persisted preferences (MMKV, a native module).
jest.mock('@/theme/ThemeSync', () => ({ useAppColorScheme: () => 'dark' }));

beforeAll(async () => {
  await i18n.changeLanguage('es');
});

describe('ChartPartView', () => {
  it('draws the server chart with its title and one legend row per month', async () => {
    await render(<ChartPartView chart={chartPartSchema.parse(chartFixture)} />);
    expect(screen.getByRole('heading')).toHaveTextContent('Nafta por mes');
    expect(screen.getByText(/enero/i)).toBeTruthy();
    expect(screen.getByText(/marzo/i)).toBeTruthy();
  });

  it('renders nothing for an empty chart', async () => {
    await render(
      <ChartPartView chart={{ kind: 'pie', title: 'Vacío', totalCents: 0, slices: [] }} />,
    );
    expect(screen.queryByRole('heading')).toBeNull();
  });
});
