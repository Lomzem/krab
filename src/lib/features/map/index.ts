export type { Spot } from './groups';
export type { Box, Camera, MapPlace, MyPosition } from './types';

export const loadChartMap = () =>
  import('./ChartMap.svelte').then((module) => module.default);
export {
  coastArea,
  coastBounds,
  coastTiles,
  downloadCoast,
  forgetCoast,
  readCoast,
  type Bounds,
  type Coast
} from './coast';
