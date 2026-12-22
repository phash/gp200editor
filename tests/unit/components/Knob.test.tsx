import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Knob } from '@/components/Knob';

function setup(props: Partial<React.ComponentProps<typeof Knob>> = {}) {
  const onChange = vi.fn();
  render(<Knob id="k" label="Gain" min={0} max={100} step={1} value={50} onChange={onChange} {...props} />);
  return { onChange, input: screen.getByRole('slider', { name: 'Gain' }) };
}

describe('Knob', () => {
  it('stays a labelled native slider, so keyboard and screen readers work', () => {
    const { input, onChange } = setup();
    expect(input).toHaveValue('50');
    fireEvent.change(input, { target: { value: '51' } });
    expect(onChange).toHaveBeenCalledWith(51);
  });

  it('turns up when dragged up and clamps at the end stop', () => {
    const { input, onChange } = setup();
    fireEvent.pointerDown(input, { button: 0, clientY: 200 });
    fireEvent.pointerMove(input, { clientY: 184 });
    expect(onChange).toHaveBeenLastCalledWith(60);
    fireEvent.pointerMove(input, { clientY: -900 });
    expect(onChange).toHaveBeenLastCalledWith(100);
  });

  it('reports only real steps, to keep MIDI traffic down', () => {
    const { input, onChange } = setup({ step: 10 });
    fireEvent.pointerDown(input, { button: 0, clientY: 200 });
    fireEvent.pointerMove(input, { clientY: 198 });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.pointerMove(input, { clientY: 190 });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(60);
  });

  it('ignores moves without a drag and after release', () => {
    const { input, onChange } = setup();
    fireEvent.pointerMove(input, { clientY: 0 });
    fireEvent.pointerDown(input, { button: 0, clientY: 200 });
    fireEvent.pointerUp(input);
    fireEvent.pointerMove(input, { clientY: 0 });
    expect(onChange).not.toHaveBeenCalled();
  });
});
