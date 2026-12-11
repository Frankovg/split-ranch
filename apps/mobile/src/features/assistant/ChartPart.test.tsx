import { beforeAll, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { shareAsync } from 'expo-sharing';
import { captureRef } from 'react-native-view-shot';
import i18n from '@/i18n';
import { ChartPartView } from './ChartPart';
import chartFixture from './fixtures/chart.json';
import { chartPartSchema } from './parts';

// The real hook reads persisted preferences (MMKV, a native module).
jest.mock('@/theme/ThemeSync', () => ({ useAppColorScheme: () => 'dark' }));
// Native modules: view capture and the share sheet.
jest.mock('react-native-view-shot', () => ({
  captureRef: jest.fn(async () => 'file:///tmp/chart.png'),
}));
jest.mock('expo-sharing', () => ({ shareAsync: jest.fn(async () => undefined) }));
// The toaster pulls in gesture handler and worklets, which need the native UI runtime.
jest.mock('sonner-native', () => ({ toast: { error: jest.fn() } }));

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

  it('renders nothing for a single slice (always 100%)', async () => {
    await render(
      <ChartPartView
        chart={{
          kind: 'pie',
          title: 'Gasto en gasolina',
          totalCents: 7135,
          slices: [{ key: 'fuel', label: 'Gasoline', cents: 7135 }],
        }}
      />,
    );
    expect(screen.queryByRole('heading')).toBeNull();
  });

  it('shares the chart as a PNG through the share sheet', async () => {
    await render(<ChartPartView chart={chartPartSchema.parse(chartFixture)} />);
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Compartir gráfico' }));
    });
    // The off-screen copy, hidden from accessibility, is captured once it is laid out.
    const snapshot = screen.getByText('Splitranch', { includeHiddenElements: true });
    await act(async () => {
      fireEvent(snapshot, 'layout', { nativeEvent: { layout: { width: 360, height: 240 } } });
      // Capture waits one frame, then the mocked capture and share resolve.
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(captureRef).toHaveBeenCalledWith(expect.anything(), {
      format: 'png',
      result: 'tmpfile',
    });
    expect(shareAsync).toHaveBeenCalledWith(
      'file:///tmp/chart.png',
      expect.objectContaining({ mimeType: 'image/png', dialogTitle: 'Nafta por mes' }),
    );
    expect(screen.queryByText('Splitranch', { includeHiddenElements: true })).toBeNull();
  });
});
