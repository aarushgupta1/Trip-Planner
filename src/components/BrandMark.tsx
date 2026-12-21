// The app mark: a folded paper plane in the ticket palette, red and blue.
const BLUE = '#2563eb';
const RED = '#dc2626';

export default function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" className="shrink-0">
      <polygon points="2,11 22,2 11.5,14" fill={RED} stroke="#ffffff" strokeWidth={0.5} strokeLinejoin="round" />
      <polygon points="22,2 15,22 11.5,14" fill={BLUE} stroke="#ffffff" strokeWidth={0.5} strokeLinejoin="round" />
      <polygon points="11.5,14 15,22 9.8,17.8" fill={BLUE} opacity={0.7} />
    </svg>
  );
}
