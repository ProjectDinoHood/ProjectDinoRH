import { motion } from 'framer-motion';

interface SparklineProps {
  data: number[];
  height?: number;
  stroke?: string;
  fill?: string;
  showFill?: boolean;
  className?: string;
}

export function Sparkline({
  data,
  height = 60,
  stroke = '#0a0a0a',
  fill = '#ccff00',
  showFill = true,
  className
}: SparklineProps) {
  const w = 300;
  const max = Math.max(...data);
  const min = Math.min(...data);
  const range = max - min || 1;
  const step = w / (data.length - 1);

  const points = data.map((v, i) => {
    const x = i * step;
    const y = height - ((v - min) / range) * (height - 10) - 5;
    return [x, y] as const;
  });

  const linePath = points.reduce((acc, [x, y], i) => {
    if (i === 0) return `M ${x} ${y}`;
    const previous = points[i - 1];
    if (!previous) return acc;
    const [px, py] = previous;
    const cx = (px + x) / 2;
    return `${acc} Q ${px} ${py} ${cx} ${(py + y) / 2} T ${x} ${y}`;
  }, '');
  const areaPath = `${linePath} L ${w} ${height} L 0 ${height} Z`;

  return (
    <svg
      viewBox={`0 0 ${w} ${height}`}
      className={className}
      width="100%"
      height={height}
      preserveAspectRatio="none"
    >
      {showFill && (
        <motion.path
          d={areaPath}
          fill={fill}
          opacity={0.25}
          initial={{ opacity: 0 }}
          animate={{ opacity: 0.25 }}
          transition={{ duration: 1.2, delay: 0.3 }}
        />
      )}
      <motion.path
        d={linePath}
        fill="none"
        stroke={stroke}
        strokeWidth={2}
        strokeLinecap="round"
        initial={{ pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 1.6, ease: [0.25, 0.1, 0.25, 1] }}
      />
      {points.slice(-1).map(([x, y], i) => (
        <motion.circle
          key={i}
          cx={x}
          cy={y}
          r={4}
          fill="#ccff00"
          stroke="#0a0a0a"
          strokeWidth={1.5}
          initial={{ scale: 0 }}
          animate={{ scale: 1 }}
          transition={{ delay: 1.7, type: 'spring', stiffness: 300 }}
        />
      ))}
    </svg>
  );
}
