import {describe, expect, it} from 'vitest';

import {UIButton} from './components/UIButton';

describe('UIElement style clearing', () => {
  it('clears paint and color style properties when assigned an empty string', () => {
    const button = new UIButton({
      label: 'Mode',
      style: {
        backgroundColor: '#3b82f6',
        borderColor: '#1d4ed8',
        innerShadowColor: '#93c5fd',
        dropShadowColor: '#000000',
        color: '#ffffff',
        ':hover': {
          backgroundColor: '#2563eb',
          color: '#f8fafc',
        },
      },
    });

    button.style.backgroundColor = '';
    button.style.borderColor = '';
    button.style.innerShadowColor = '';
    button.style.dropShadowColor = '';
    button.style.color = '';
    button.style[':hover']!.backgroundColor = '';

    expect(button.style.backgroundColor).toBeUndefined();
    expect('backgroundColor' in button.style).toBe(false);
    expect(button.style.borderColor).toBeUndefined();
    expect('borderColor' in button.style).toBe(false);
    expect(button.style.innerShadowColor).toBeUndefined();
    expect('innerShadowColor' in button.style).toBe(false);
    expect(button.style.dropShadowColor).toBeUndefined();
    expect('dropShadowColor' in button.style).toBe(false);
    expect(button.style.color).toBeUndefined();
    expect('color' in button.style).toBe(false);
    expect(button.style[':hover']?.backgroundColor).toBeUndefined();
    expect('backgroundColor' in button.style[':hover']!).toBe(false);
    expect(button.style[':hover']?.color).toBe('#f8fafc');

    button.style = {
      backgroundColor: '',
      ':hover': {backgroundColor: '', borderColor: '#ffffff'},
    };
    expect('backgroundColor' in button.style).toBe(false);
    expect('backgroundColor' in button.style[':hover']!).toBe(false);
    expect(button.style[':hover']?.borderColor).toBe('#ffffff');

    button.style[':hover'] = {
      backgroundColor: '',
      color: '#e2e8f0',
    };
    expect(button.style[':hover']?.backgroundColor).toBeUndefined();
    expect('backgroundColor' in button.style[':hover']!).toBe(false);
    expect(button.style[':hover']?.color).toBe('#e2e8f0');
  });

  it('still rejects whitespace-only strings, empty gradient stops, and non-color empty strings', () => {
    const button = new UIButton({label: 'Mode'});

    expect(() => {
      button.style.backgroundColor = '   ';
    }).toThrow('UI style "backgroundColor" must be a valid paint.');

    expect(() => {
      button.style.color = '   ';
    }).toThrow('UI style "color" must be a valid color.');

    expect(() => {
      button.style.backgroundColor = {
        gradientType: 'linear',
        stops: [
          {position: 0, color: ''},
          {position: 1, color: '#ffffff'},
        ],
      };
    }).toThrow('UI style "backgroundColor" must be a valid paint.');

    expect(() => {
      button.style.borderWidth = '' as never;
    }).toThrow('UI style "borderWidth" must be a finite number.');

    expect(() => {
      button.style[':hover'] = '' as never;
    }).toThrow('UI style ":hover" must be an object.');
  });
});
