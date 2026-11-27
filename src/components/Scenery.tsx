import { useId } from 'react';

export default function Scenery({ small = false }: { small?: boolean }) {
  const uniqueId = useId();
  const prefix = `${small ? 'small' : 'hero'}-${uniqueId}`;
  return <svg className="scenery" viewBox="0 0 1000 540" fill="none" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <linearGradient id={`${prefix}-sky`} x1="500" y1="0" x2="500" y2="540" gradientUnits="userSpaceOnUse"><stop stopColor="#102b3d"/><stop offset=".5" stopColor="#608c8a"/><stop offset="1" stopColor="#a7b9a2"/></linearGradient>
      <radialGradient id={`${prefix}-glow`}><stop stopColor="#e0e8c0" stopOpacity=".5"/><stop offset="1" stopColor="#c3ddc5" stopOpacity="0"/></radialGradient>
      <linearGradient id={`${prefix}-lake`} x1="500" y1="350" x2="500" y2="540" gradientUnits="userSpaceOnUse"><stop stopColor="#729593"/><stop offset="1" stopColor="#203c40"/></linearGradient>
      <linearGradient id={`${prefix}-moon`} x1="690" y1="84" x2="766" y2="150" gradientUnits="userSpaceOnUse"><stop stopColor="#eee8cb"/><stop offset="1" stopColor="#c4d4be"/></linearGradient>
      <filter id={`${prefix}-texture`}><feTurbulence type="fractalNoise" baseFrequency=".7" numOctaves="3" stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncA type="linear" slope=".045"/></feComponentTransfer><feBlend in="SourceGraphic" mode="soft-light"/></filter>
    </defs>
    <g filter={`url(#${prefix}-texture)`}>
      <path fill={`url(#${prefix}-sky)`} d="M0 0h1000v540H0z"/>
      <ellipse cx="745" cy="160" rx="230" ry="200" fill={`url(#${prefix}-glow)`}/>
      <circle cx="725" cy="117" r="43" fill={`url(#${prefix}-moon)`}/>
      <path d="m0 280 65-33 55 23 65-48 75 48 93-53 48 24 64-18 60 39 55-30 70 27 55-63 60 34 63-30 60 59 52-16 60 36v210H0Z" fill="#638681"/>
      <path d="m0 328 90-47 80 23 90-74 72 43 81-87 52 49 42-18 83 83 63-39 79 61 70-72 55 28 80-43 63 53v252H0Z" fill="#345b5b"/>
      <path d="m0 352 105-34 69 28 81-33 82 18 95-48 64 47 75-25 88 46 80-35 78 34 80-34 103 23v201H0Z" fill="#244b4d"/>
      <path d="M0 371c140-14 239 5 375-1s245-7 325-2 193-11 300-3v175H0Z" fill={`url(#${prefix}-lake)`}/>
      <path d="M542 392h160m-92 13h192m-259 12h136m-67 17h210m-162 17h157m-271 24h204m-113 23h240" stroke="#b5c7b2" strokeOpacity=".18"/>
      <path d="m0 365 74-25 66 38 105-2 113 46-32 15-144-6-85 32L0 451Z" fill="#142f35"/>
      <path d="m1000 347-76 33-74-10-85 36 56 18 63-4 116 30Z" fill="#193b3e"/>
      <path d="M0 497c110-42 150-24 225-15s82 41 160 58H0Z" fill="#10262c"/>
      <path d="m1000 452-52 12-17 26-42 3-33 26-87 21h231Z" fill="#122c30"/>
      <g fill="#102b30"><path d="m888 334 14-40 13 40h-8l12 24h-12l15 28h-40l14-28h-11l11-24Z"/><path d="m932 347 12-33 11 33h-7l10 22h-10l13 24h-35l12-24h-9l10-22Z"/></g>
      <g fill="#c5d4c3" opacity=".55"><circle cx="502" cy="69" r="1"/><circle cx="851" cy="74" r="1.2"/><circle cx="612" cy="40" r=".8"/><circle cx="931" cy="138" r="1"/><circle cx="800" cy="31" r=".7"/></g>
    </g>
  </svg>;
}
