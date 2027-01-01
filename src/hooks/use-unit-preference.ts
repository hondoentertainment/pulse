import { useLocalKV } from '@/hooks/use-local-kv'

export type UnitSystem = 'imperial' | 'metric'

export function useUnitPreference() {
  const [unitSystem, setUnitSystem] = useLocalKV<UnitSystem>('unitSystem', 'imperial')
  
  return {
    unitSystem: unitSystem || 'imperial',
    setUnitSystem,
    isImperial: unitSystem === 'imperial',
    isMetric: unitSystem === 'metric'
  }
}
