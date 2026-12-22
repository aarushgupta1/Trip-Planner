import { toUnit, useTempUnit } from '@/lib/tempUnit';
import {
  GRID_START_HOUR,
  GRID_END_HOUR,
  PIXELS_PER_HOUR,
  LODGING_BAR_PX,
  formatHour,
} from '@/lib/timeUtils';
import { FEELS_LIKE_GAP, HourlyPoint, weatherCodeInfo } from '@/lib/weather';

// The hour labels down the left edge. While a day's hourly weather is on, each
// hour also shows its weather right beside the time.
export default function TimeLabels({ widthPx = 64, hourly = null }: { widthPx?: number; hourly?: HourlyPoint[] | null }) {
  const unit = useTempUnit();
  const hours = Array.from(
    { length: GRID_END_HOUR - GRID_START_HOUR },
    (_, i) => GRID_START_HOUR + i
  );
  // Same strips above and below as each day column, so the hours line up.
  const totalHeight = (GRID_END_HOUR - GRID_START_HOUR) * PIXELS_PER_HOUR + 2 * LODGING_BAR_PX;

  return (
    <div
      className="shrink-0 border-r border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 transition-[width] duration-200"
      style={{ height: totalHeight, width: widthPx }}
    >
      <div style={{ height: LODGING_BAR_PX }} aria-hidden />
      {hours.map((hour, i) => {
        // The first row has no visible time label, so it gets no weather either.
        const point = i === 0 ? undefined : hourly?.find((p) => p.hour === hour);
        const info = point ? weatherCodeInfo(point.code) : null;
        const rain = point?.rain && point.rain.value > 0
          ? point.rain.kind === 'chance'
            ? `, ${point.rain.value}% chance of rain`
            : `, ${point.rain.value} in of rain`
          : '';
        return (
          <div key={hour} className="flex items-start pl-1.5 pr-2" style={{ height: PIXELS_PER_HOUR }}>
            {/* Weather sits to the left of the time; the time keeps its usual spot at the
                right edge next to the grid. */}
            <div className="flex w-full items-center justify-end" style={{ marginTop: -6 }}>
              {point && info && (
                <span
                  className="mr-1.5 flex items-center gap-0.5 whitespace-nowrap text-[10px] leading-none text-gray-700 dark:text-gray-200"
                  title={`${formatHour(hour)}: ${info.label}, ${toUnit(point.temp, unit)}°${point.feels != null && Math.abs(point.feels - point.temp) >= FEELS_LIKE_GAP ? ` (feels like ${toUnit(point.feels, unit)}°)` : ''}${rain}`}
                >
                  <span className="text-[11px]">{info.icon}</span>
                  <span className="font-semibold tabular-nums">{toUnit(point.temp, unit)}°</span>
                </span>
              )}
              <span className="w-9 shrink-0 text-right text-[10px] font-medium leading-none text-gray-400 dark:text-gray-500">
                {i !== 0 ? formatHour(hour) : ''}
              </span>
            </div>
          </div>
        );
      })}
      <div style={{ height: LODGING_BAR_PX }} aria-hidden />
    </div>
  );
}
