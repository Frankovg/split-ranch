import { describe, expect, it, jest } from '@jest/globals';
import { render, screen, userEvent } from '@testing-library/react-native';
import { Checkbox } from './Checkbox';

describe('Checkbox', () => {
  it('reports the toggled value when pressed', async () => {
    const user = userEvent.setup();
    const onCheckedChange = jest.fn();
    await render(<Checkbox checked={false} onCheckedChange={onCheckedChange} accessibilityLabel='Ana' />);

    const box = screen.getByRole('checkbox', { name: 'Ana' });
    expect(box).not.toBeChecked();
    await user.press(box);

    expect(onCheckedChange).toHaveBeenCalledWith(true);
  });

  it('exposes the checked state and ignores presses while disabled', async () => {
    const user = userEvent.setup();
    const onCheckedChange = jest.fn();
    await render(<Checkbox checked onCheckedChange={onCheckedChange} accessibilityLabel='Bea' disabled />);

    const box = screen.getByRole('checkbox', { name: 'Bea' });
    expect(box).toBeChecked();
    await user.press(box);

    expect(onCheckedChange).not.toHaveBeenCalled();
  });
});
