// Foreign-territory exclusion polygons ([lng, lat] rings) for U.S. border-adjacent markets.
// Coordinates inside these polygons fall outside U.S. territory (Canada or Mexico)
// even when they sit inside a square search box around the city center.
export const US_BORDER_EXCLUSIONS: Record<string, readonly (readonly [number, number])[]> = {
  "detroit": [
    [-83.148, 42.080],
    [-83.146, 42.150],
    [-83.140, 42.195],
    [-83.133, 42.225],
    [-83.124, 42.255],
    [-83.112, 42.275],
    [-83.095, 42.295],
    [-83.078, 42.310],
    [-83.060, 42.319],
    [-83.045, 42.324],
    [-83.030, 42.327],
    [-83.012, 42.330],
    [-82.990, 42.333],
    [-82.965, 42.338],
    [-82.940, 42.345],
    [-82.920, 42.354],
    [-82.905, 42.365],
    [-82.880, 42.390],
    [-82.820, 42.450],
    [-82.500, 42.450],
    [-82.500, 42.000],
    [-83.148, 42.000]
  ],
  "el-paso": [
    [-106.800, 31.784],
    [-106.529, 31.784],
    [-106.522, 31.773],
    [-106.512, 31.763],
    [-106.502, 31.756],
    [-106.492, 31.749],
    [-106.485, 31.747],
    [-106.472, 31.750],
    [-106.458, 31.758],
    [-106.448, 31.765],
    [-106.435, 31.764],
    [-106.420, 31.754],
    [-106.405, 31.742],
    [-106.385, 31.725],
    [-106.365, 31.705],
    [-106.345, 31.682],
    [-106.330, 31.662],
    [-106.310, 31.640],
    [-106.280, 31.615],
    [-106.200, 31.560],
    [-106.200, 31.200],
    [-106.800, 31.200]
  ],
  "san-diego": [
    [-117.300, 32.534],
    [-117.124, 32.534],
    [-117.040, 32.542],
    [-116.950, 32.550],
    [-116.850, 32.556],
    [-116.600, 32.570],
    [-116.600, 32.200],
    [-117.300, 32.200]
  ]
} as const

export function isPointInPolygon(
  lng: number,
  lat: number,
  polygon: readonly (readonly [number, number])[],
): boolean {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i][0]
    const yi = polygon[i][1]
    const xj = polygon[j][0]
    const yj = polygon[j][1]
    const intersects = (yi > lat) !== (yj > lat)
      && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi
    if (intersects) inside = !inside
  }
  return inside
}

export function isInForeignBorderExclusion(
  lat: number,
  lng: number,
  cityKey?: string | null,
): boolean {
  if (cityKey) {
    const poly = US_BORDER_EXCLUSIONS[cityKey]
    return poly ? isPointInPolygon(lng, lat, poly) : false
  }
  return Object.values(US_BORDER_EXCLUSIONS).some((poly) => isPointInPolygon(lng, lat, poly))
}
