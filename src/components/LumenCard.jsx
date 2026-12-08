import React, { useRef } from 'react';

export default function LumenCard({
  children,
  className = '',
  lift = true,
  onClick,
  style,
  as: Tag = 'div',
}) {
  const ref = useRef(null);

  const handleMouseMove = (e) => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${e.clientX - rect.left}px`);
    el.style.setProperty('--my', `${e.clientY - rect.top}px`);
  };

  return (
    <Tag
      ref={ref}
      onMouseMove={handleMouseMove}
      onClick={onClick}
      style={style}
      className={`lumen-card ${lift ? 'lumen-card-lift' : ''} ${className}`}
    >
      {children}
    </Tag>
  );
}
