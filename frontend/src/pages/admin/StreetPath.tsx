import { CircleMarker, MapContainer, Polyline, TileLayer, useMapEvents } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { MAP_ATTRIBUTION, MAP_TILE_URL } from '../../data/mapTiles';

type Point = [number, number];
type Props = { points: Point[]; onChange: (points: Point[]) => void };

function PathLayer({ points, onChange }: Props) {
  useMapEvents({
    click({ latlng }) {
      const { lat, lng } = latlng.wrap();
      if (points.some(([y, x]) => y === lat && x === lng)) return;
      onChange([...points, [lat, lng]]);
    },
  });
  return <>
    <Polyline positions={points} color="#c62615" weight={4} interactive={false} />
    {points.map(point => <CircleMarker key={point.join(',')} center={point} radius={5}
      color="white" weight={2} fillColor="#c62615" fillOpacity={1} interactive={false} />)}
  </>;
}

export function StreetPath({ points, onChange }: Props) {
  return <div className="space-y-2">
    <div className="flex items-center justify-between">
      <span className="font-bold" aria-live="polite">Точки улицы · {points.length}</span>
      <button type="button" className="font-bold text-red-700 disabled:text-neutral-400"
        disabled={!points.length} onClick={() => onChange(points.slice(0, -1))}>Отменить точку</button>
    </div>
    <p>Приблизьте карту и отметьте начало улицы, повороты и конец по порядку.</p>
    <MapContainer center={[56.49, 84.96]} zoom={13} doubleClickZoom={false}
      className="isolate z-0 h-56 rounded-xl border border-neutral-200" style={{ cursor: 'crosshair' }}>
      <TileLayer url={MAP_TILE_URL} attribution={MAP_ATTRIBUTION} />
      <PathLayer points={points} onChange={onChange} />
    </MapContainer>
  </div>;
}
