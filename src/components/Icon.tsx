import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, AudioLines, Cable, Check, ChevronDown,
  ChevronLeft, ChevronRight, CircleHelp, Compass, Film, Globe2, Grid2X2,
  Heart, House, Info, Keyboard, ListFilter, Maximize2, Monitor, Moon, MoreHorizontal,
  Pause, Play, Plus, Power, Radio, RotateCcw, Search, Settings2, SkipBack,
  SkipForward, SlidersHorizontal, Sparkles, Tv, Unplug, Usb, Volume2,
  VolumeX, Wifi, X, Youtube,
} from 'lucide-react';

const icons = {
  down: ArrowDown, left: ArrowLeft, right: ArrowRight, up: ArrowUp, audio: AudioLines,
  cable: Cable, check: Check, chevronDown: ChevronDown, chevronLeft: ChevronLeft,
  chevronRight: ChevronRight, help: CircleHelp, compass: Compass, film: Film,
  globe: Globe2, grid: Grid2X2, heart: Heart, home: House, info: Info,
  keyboard: Keyboard, filter: ListFilter, expand: Maximize2, monitor: Monitor,
  moon: Moon, more: MoreHorizontal, pause: Pause, play: Play, plus: Plus,
  power: Power, radio: Radio, reset: RotateCcw, search: Search, settings: Settings2,
  skipBack: SkipBack, skipForward: SkipForward, sliders: SlidersHorizontal,
  sparkles: Sparkles, tv: Tv, unplug: Unplug, usb: Usb, volume: Volume2,
  muted: VolumeX, wifi: Wifi, close: X, youtube: Youtube,
};
export type IconName = keyof typeof icons;
export default function Icon({ name, size = 20, className = '' }: { name: IconName; size?: number; className?: string }) {
  const Component = icons[name];
  return <Component size={size} strokeWidth={1.65} aria-hidden="true" className={className} />;
}
