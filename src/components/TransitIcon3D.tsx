import React from 'react';
import { Image, type ImageStyle, type StyleProp } from 'react-native';

export type TransitIcon3DKind = 'bus' | 'metro' | 'tram';

const TRANSIT_ICON_SOURCES: Record<TransitIcon3DKind, number> = {
  bus: require('../../assets/icons/transit-bus.png'),
  metro: require('../../assets/icons/transit-metro.png'),
  tram: require('../../assets/icons/transit-tram.png'),
};

/** Tight 512x320 Blender icon framing ratio (1.6:1) */
const ICON_ASPECT_RATIO = 1.6;

export interface TransitIcon3DProps {
  kind: TransitIcon3DKind;
  size?: number;
  style?: StyleProp<ImageStyle>;
}

/**
 * Renders a Blender-rendered 3D transparent RGBA icon for Warsaw public transit
 * (`bus` Solaris Urbino 18, `metro` Škoda Varsovia, `tram` PESA Swing 120Na).
 */
export function TransitIcon3D({ kind, size = 18, style }: TransitIcon3DProps) {
  return (
    <Image
      source={TRANSIT_ICON_SOURCES[kind]}
      style={[{ width: Math.round(size * ICON_ASPECT_RATIO), height: size }, style]}
      resizeMode="contain"
      accessibilityIgnoresInvertColors
    />
  );
}
