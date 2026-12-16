import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { errorMessage, listAllMyRequests } from '../../api';
import { TILE_BASE_URL, TILE_URL } from '../../config';
import { colors, fontSize, statusColors } from '../../theme';
import type { Report } from '../../types';

// Карта: Leaflet.js + тайлы стенда внутри WebView (СВ-4, ЧТЗ табл. 2).
const CENTER = { lat: 56.4846, lng: 84.9476 }; // Томск

function buildHtml(reports: Report[]) {
  const data = reports
    .filter((r) => r.lat !== null && r.lng !== null)
    .map((r) => ({
      id: r.id,
      lat: r.lat,
      lng: r.lng,
      color: statusColors[r.status],
      address: r.address ?? 'Адрес не указан',
      status: r.status,
    }));
  return `<!DOCTYPE html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no"/>
<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.css"/>
<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/leaflet.markercluster/1.5.3/MarkerCluster.css"/>
<style>
html,body,#map{height:100%;margin:0;background:#eee}
.leaflet-div-icon{background:transparent;border:0}
.report-cluster{width:30px;height:30px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:#C42915;border:2px solid white;color:white;font:bold 12px sans-serif;box-shadow:0 2px 6px rgba(0,0,0,.3)}
.cluster-list{max-height:220px;overflow-y:auto;min-width:190px}
.cluster-list button{display:block;width:100%;padding:10px 8px;border:0;border-bottom:1px solid #ddd;background:white;text-align:left;color:#1B1B1B;font-size:14px}
.cluster-list button:last-child{border-bottom:0}
.cluster-list button:active{background:#f2f2f2}
</style></head>
<body><div id="map"></div>
<script src="https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.js"></script>
<script src="https://cdnjs.cloudflare.com/ajax/libs/leaflet.markercluster/1.5.3/leaflet.markercluster.js"></script>
<script>
var reports = ${JSON.stringify(data)};
var worldBounds = L.latLngBounds([[-85.05112878, -180], [85.05112878, 180]]);
var map = L.map('map', {
  minZoom: 2,
  maxBounds: worldBounds,
  maxBoundsViscosity: 1
}).setView([${CENTER.lat}, ${CENTER.lng}], 13);
map.attributionControl.setPrefix(false);
L.tileLayer(${JSON.stringify(TILE_URL)}, {
  minZoom: 2, maxZoom: 19, noWrap: true, bounds: worldBounds,
  attribution: '&copy; OpenStreetMap'
}).addTo(map);
function openReport(id) {
  if (window.ReactNativeWebView) {
    window.ReactNativeWebView.postMessage(String(id));
  } else if (window.parent) {
    window.parent.postMessage(String(id), '*');
  }
}
var markers = L.markerClusterGroup({
  maxClusterRadius: 48,
  zoomToBoundsOnClick: false,
  spiderfyOnMaxZoom: false,
  iconCreateFunction: function (cluster) {
    return L.divIcon({
      className: 'leaflet-div-icon',
      html: '<div class="report-cluster">' + cluster.getChildCount() + '</div>',
      iconSize: [30, 30],
      iconAnchor: [15, 15]
    });
  }
});
markers.on('clusterclick', function (event) {
  var list = document.createElement('div');
  list.className = 'cluster-list';
  event.layer.getAllChildMarkers().forEach(function (marker) {
    var report = marker.options.report;
    var button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Заявка #' + report.id + ' · ' + report.status + ' · ' + report.address;
    button.addEventListener('click', function () {
      openReport(report.id);
    });
    list.appendChild(button);
  });
  L.popup({ maxWidth: 300, maxHeight: 260 })
    .setLatLng(event.latlng)
    .setContent(list)
    .openOn(map);
});
reports.forEach(function (r) {
  var marker = L.marker([r.lat, r.lng], {
    icon: L.divIcon({
      className: 'leaflet-div-icon',
      html: '<div style="background-color:' + r.color + ';width:18px;height:18px;border-radius:50%;border:2px solid white;box-shadow:0 2px 6px rgba(0,0,0,.3)"></div>',
      iconSize: [18, 18],
      iconAnchor: [9, 9]
    })
  });
  marker.options.report = r;
  marker.on('click', function () { openReport(r.id); });
  markers.addLayer(marker);
});
map.addLayer(markers);
if (reports.length) map.fitBounds(markers.getBounds(), { padding: [32, 32], maxZoom: 16 });
</script></body></html>`;
}

export default function MapScreen() {
  const nav = useNavigation<any>();
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [reports, setReports] = useState<Report[]>([]);
  const [error, setError] = useState<string | null>(null);

  useFocusEffect(useCallback(() => {
    let active = true;
    setLoading(true);
    listAllMyRequests()
      .then((items) => {
        if (active) {
          setReports(items);
          setError(null);
        }
      })
      .catch((cause: unknown) => {
        if (active) setError(errorMessage(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []));

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const handler = (e: MessageEvent) => {
      const id = Number(e.data);
      if (Number.isSafeInteger(id) && id > 0) {
        nav.navigate('ReportDetails', { id });
      }
    };
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, [nav]);

  const html = useMemo(() => buildHtml(reports), [reports]);

  return (
    <View style={styles.flex}>
      {Platform.OS === 'web' ? (
        <iframe
          srcDoc={html}
          style={{ width: '100%', height: '100%', border: 'none' }}
          onLoad={() => setLoading(false)}
        />
      ) : (
        <WebView
          style={styles.flex}
          originWhitelist={['*']}
          source={{ html, baseUrl: TILE_BASE_URL }}
          javaScriptEnabled
          onLoadEnd={() => setLoading(false)}
          onError={() => { setLoading(false); setFailed(true); }}
          onMessage={(e) => {
            const id = Number(e.nativeEvent.data);
            if (Number.isSafeInteger(id) && id > 0) nav.navigate('ReportDetails', { id });
          }}
        />
      )}
      {loading && (
        <View style={styles.overlay}><ActivityIndicator color={colors.primary} /></View>
      )}
      {failed && (
        <View style={styles.overlay}>
          <Text style={styles.msg}>Карта недоступна. Проверьте интернет. Заявки можно открыть в разделе «Мои заявки».</Text>
        </View>
      )}
      {!loading && error && (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  overlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.white, padding: 24 },
  msg: { textAlign: 'center', fontSize: fontSize.sm, color: colors.text },
  errorBanner: { position: 'absolute', left: 12, right: 12, bottom: 16, padding: 12, backgroundColor: 'rgba(255,255,255,0.94)', borderRadius: 8 },
  errorText: { textAlign: 'center', fontSize: fontSize.xs + 1, color: colors.primary },
});