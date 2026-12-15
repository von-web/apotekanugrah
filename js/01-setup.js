const { useState, useEffect, useRef, useMemo, useCallback } = React;

// Safe Motion wrapper (works with Framer Motion CDN or seamless fallback)
const MotionLib = window.Motion || {};
const motion = MotionLib.motion || {
  div: ({ children, className, style, onClick, ...rest }) => (
    <div className={className} style={style} onClick={onClick}>{children}</div>
  )
};

// Bagikan ke file lain (Babel standalone mengeksekusi tiap file terpisah)
Object.assign(window, { useState, useEffect, useRef, useMemo, useCallback, MotionLib, motion });
