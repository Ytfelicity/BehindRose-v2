import { useState, type ReactNode } from 'react';
import ClickSpark from '@/components/reactbits/ClickSpark/ClickSpark';

// The diagnostic engine attaches handlers to these elements once. Keep the
// same DOM nodes across motion changes, page switches and live readings.
export function SparkActions({ children }: { children: ReactNode }) {
  const content = <div className="rb-spark-content">{children}</div>;
  const [reduced] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  return <div className="rb-spark-actions">{reduced ? content :
    <ClickSpark sparkColor="#ffabb4" sparkSize={5} sparkRadius={16} sparkCount={5} duration={260}>{content}</ClickSpark>}
  </div>;
}
