// =========================================================================
// 4. GSAP + SCROLLTRIGGER WORD-BY-WORD REVEAL HEADING COMPONENT
// =========================================================================
const RevealHeading = ({ as = 'h2', text, className = '', triggerKey = '' }) => {
  const containerRef = useRef(null);
  const Tag = as;

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !window.gsap) return;
    const words = el.querySelectorAll('.word-inner');
    if (!words.length) return;

    try {
      if (window.ScrollTrigger) {
        window.gsap.registerPlugin(window.ScrollTrigger);
        window.gsap.fromTo(
          words,
          { yPercent: 105, opacity: 0 },
          {
            yPercent: 0,
            opacity: 1,
            duration: 0.65,
            stagger: 0.045,
            ease: 'power3.out',
            scrollTrigger: {
              trigger: el,
              start: 'top 92%',
              once: true
            }
          }
        );
      } else {
        window.gsap.fromTo(
          words,
          { yPercent: 105, opacity: 0 },
          { yPercent: 0, opacity: 1, duration: 0.65, stagger: 0.045, ease: 'power3.out' }
        );
      }
    } catch (err) {
      console.warn('GSAP reveal fallback:', err);
    }
  }, [text, triggerKey]);

  const wordsList = String(text || '').split(' ');

  return (
    <Tag ref={containerRef} className={className}>
      {wordsList.map((word, idx) => (
        <span key={idx} className="word-clip">
          <span className="word-inner">{word}</span>
        </span>
      ))}
    </Tag>
  );
};

// Bagikan ke file lain (Babel standalone mengeksekusi tiap file terpisah)
Object.assign(window, { RevealHeading });
