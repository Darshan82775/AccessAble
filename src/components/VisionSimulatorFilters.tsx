export type VisionSimulationMode =
  | 'normal'
  | 'protanopia'
  | 'deuteranopia'
  | 'tritanopia'
  | 'achromatopsia'
  | 'low_vision_blur';

export const VISION_MODE_OPTIONS: Array<{ value: VisionSimulationMode; label: string }> = [
  { value: 'normal', label: 'Normal Vision' },
  { value: 'protanopia', label: 'Protanopia (Red-Blind)' },
  { value: 'deuteranopia', label: 'Deuteranopia (Green-Blind)' },
  { value: 'tritanopia', label: 'Tritanopia (Blue-Blind)' },
  { value: 'achromatopsia', label: 'Achromatopsia (Monochrome)' },
  { value: 'low_vision_blur', label: 'Low-Vision (Cataract / Contrast Loss)' },
];

export function getVisionFilterCss(mode: VisionSimulationMode): string {
  switch (mode) {
    case 'protanopia':
      return 'url(#accessable-protanopia)';
    case 'deuteranopia':
      return 'url(#accessable-deuteranopia)';
    case 'tritanopia':
      return 'url(#accessable-tritanopia)';
    case 'achromatopsia':
      return 'grayscale(100%) contrast(92%)';
    case 'low_vision_blur':
      return 'blur(1.8px) contrast(72%) brightness(1.06)';
    default:
      return 'none';
  }
}

export function VisionSimulatorSvgDefs() {
  return (
    <svg aria-hidden="true" className="pointer-events-none fixed h-0 w-0 overflow-hidden">
      <defs>
        <filter id="accessable-protanopia">
          <feColorMatrix
            type="matrix"
            values="0.567, 0.433, 0,     0, 0
                    0.558, 0.442, 0,     0, 0
                    0,     0.242, 0.758, 0, 0
                    0,     0,     0,     1, 0"
          />
        </filter>
        <filter id="accessable-deuteranopia">
          <feColorMatrix
            type="matrix"
            values="0.625, 0.375, 0,   0, 0
                    0.7,   0.3,   0,   0, 0
                    0,     0.3,   0.7, 0, 0
                    0,     0,     0,   1, 0"
          />
        </filter>
        <filter id="accessable-tritanopia">
          <feColorMatrix
            type="matrix"
            values="0.95, 0.05,  0,     0, 0
                    0,    0.433, 0.567, 0, 0
                    0,    0.475, 0.525, 0, 0
                    0,    0,     0,     1, 0"
          />
        </filter>
      </defs>
    </svg>
  );
}
