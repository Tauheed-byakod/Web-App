import { MapContainer, TileLayer, Marker, Popup, useMap, useMapEvents } from 'react-leaflet';
import { Link } from 'react-router-dom';
import MarkerClusterGroup from 'react-leaflet-cluster';
import L from 'leaflet';
import { useEffect } from 'react';
import 'leaflet/dist/leaflet.css';
import 'leaflet.markercluster/dist/MarkerCluster.css';
import 'leaflet.markercluster/dist/MarkerCluster.Default.css';

const pin = (color = '#0e9f91') => L.divIcon({
  className: 'civic-pin-wrap',
  html: `<span class="civic-pin" style="--pin:${color}"><i></i></span>`,
  iconSize: [28, 36],
  iconAnchor: [14, 34]
});

const statusColor = {
  Reported: '#ef4444',
  Acknowledged: '#f59e0b',
  'In Progress': '#2563eb',
  Resolved: '#0e9f91',
  Rejected: '#64748b'
};

function ClickHandler({ onPick }) {
  useMapEvents({
    click(event) {
      onPick?.([event.latlng.lat, event.latlng.lng]);
    }
  });
  return null;
}

function MapController({ value, center }) {
  const map = useMap();

  useEffect(() => {
    const timer = window.setTimeout(() => map.invalidateSize(), 60);
    return () => window.clearTimeout(timer);
  }, [map]);

  const target = value || center;
  const lat = target?.[0];
  const lng = target?.[1];
  useEffect(() => {
    if (lat != null && lng != null) {
      map.flyTo([lat, lng], map.getZoom(), { duration: 0.45 });
    }
  }, [map, lat, lng]);

  return null;
}

export function LocationMap({
  value = null,
  center = null,
  onPick,
  issues = [],
  interactive = true,
  staticPreview = false,
  height = '100%',
  zoom = 14
}) {
  const mapCenter = value || center || [12.9716, 77.5946];

  return (
    <MapContainer
      center={mapCenter}
      zoom={zoom}
      zoomControl={!staticPreview}
      attributionControl={!staticPreview}
      scrollWheelZoom={!staticPreview}
      dragging={!staticPreview}
      doubleClickZoom={!staticPreview}
      className="map-canvas"
      style={{ height, minHeight: height }}
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <MapController value={value} center={center} />
      {interactive && <ClickHandler onPick={onPick} />}
      {value && <Marker position={value} icon={pin('#0e9f91')} />}
      {issues.length > 0 && (
        <MarkerClusterGroup chunkedLoading>
          {issues.map(issue => (
            <Marker
              key={issue.id}
              position={[issue.latitude, issue.longitude]}
              icon={pin(statusColor[issue.status])}
            >
              <Popup>
                <div className="min-w-44">
                  <p className="text-[10px] font-bold text-teal-700">{issue.category} · {issue.status}</p>
                  <p className="mt-1 text-xs font-extrabold text-slate-900">{issue.title}</p>
                  {issue.ward_name && <p className="mt-0.5 text-[10px] text-slate-500">{issue.ward_name}</p>}
                  <Link className="mt-2 inline-block text-[11px] font-bold text-teal-700 hover:underline" to={`/issues/${issue.id}`}>
                    Open report →
                  </Link>
                </div>
              </Popup>
            </Marker>
          ))}
        </MarkerClusterGroup>
      )}
    </MapContainer>
  );
}
