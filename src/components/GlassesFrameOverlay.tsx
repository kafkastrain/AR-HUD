interface GlassesFrameOverlayProps {
  highContrast: boolean;
  doorbellActive: boolean;
}

/**
 * First-person through-the-spectacles optical overlay (1600×900 viewBox).
 * Masks everything outside the left and right Wayfarer lenses to pure black (#000000),
 * renders sculpted dark acetate rims, nose bridge, subtle inner bevel speculars,
 * faint anti-reflective lens sheen, and a subtle right-temple waveguide coupling glow.
 */
export function GlassesFrameOverlay({
  highContrast,
  doorbellActive,
}: GlassesFrameOverlayProps) {
  // Authentic Wayfarer-style ergonomic binocular lens paths (exact mirror symmetry around x=800)
  // Left lens:  x ≈ 108..722, y ≈ 170..730
  // Right lens: x ≈ 878..1492, y ≈ 170..730
  const leftLensPath =
    'M 192 172 C 335 164, 560 166, 672 184 C 718 192, 734 226, 728 292 C 722 390, 706 540, 666 636 C 632 712, 542 736, 412 736 C 276 736, 178 708, 142 620 C 106 530, 98 372, 108 264 C 115 202, 144 175, 192 172 Z';

  const rightLensPath =
    'M 1408 172 C 1265 164, 1040 166, 928 184 C 882 192, 866 226, 872 292 C 878 390, 894 540, 934 636 C 968 712, 1058 736, 1188 736 C 1324 736, 1422 708, 1458 620 C 1494 530, 1502 372, 1492 264 C 1485 202, 1456 175, 1408 172 Z';

  // Sculpted outer Wayfarer frame silhouette (slightly wider than lenses so the dark rim reads naturally against pitch black)
  const outerFramePath =
    'M 54 202 C 62 142, 114 126, 186 122 C 342 114, 578 118, 696 138 C 742 146, 764 170, 800 170 C 836 170, 858 146, 904 138 C 1022 118, 1258 114, 1414 122 C 1486 126, 1538 142, 1546 202 C 1554 260, 1554 338, 1544 434 C 1532 544, 1516 626, 1488 684 C 1446 764, 1344 786, 1188 786 C 1046 786, 944 756, 896 672 C 864 614, 852 508, 840 374 C 835 326, 822 302, 800 302 C 778 302, 765 326, 760 374 C 748 508, 736 614, 704 672 C 656 756, 554 786, 412 786 C 256 786, 154 764, 112 684 C 84 626, 68 544, 56 434 C 46 338, 46 260, 54 202 Z';

  const prismGlowColor = doorbellActive
    ? 'rgba(251, 191, 36, 0.36)'
    : highContrast
      ? 'rgba(255, 213, 79, 0.24)'
      : 'rgba(103, 232, 249, 0.28)';

  return (
    <div
      className="pointer-events-none absolute inset-0 z-15 overflow-hidden"
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 1600 900"
        preserveAspectRatio="none"
        className="h-full w-full"
      >
        <defs>
          {/* Mask: white = opaque pitch black surround; black = clear open lenses */}
          <mask id="spectacles-lens-cutout">
            <rect x="0" y="0" width="1600" height="900" fill="white" />
            <path d={leftLensPath} fill="black" />
            <path d={rightLensPath} fill="black" />
          </mask>

          {/* Mask to isolate only the sculpted Wayfarer acetate frame body */}
          <mask id="spectacles-frame-body-mask">
            <rect x="0" y="0" width="1600" height="900" fill="black" />
            <path d={outerFramePath} fill="white" />
            <path d={leftLensPath} fill="black" />
            <path d={rightLensPath} fill="black" />
          </mask>

          {/* Subtle satin-matte dark obsidian acetate sheen */}
          <linearGradient id="acetate-grad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#202530" />
            <stop offset="22%" stopColor="#12151c" />
            <stop offset="55%" stopColor="#0b0d12" />
            <stop offset="88%" stopColor="#151922" />
            <stop offset="100%" stopColor="#090a0e" />
          </linearGradient>

          {/* Subtle anti-reflective optical lens coating sheen */}
          <linearGradient id="ar-lens-sheen" x1="10%" y1="0%" x2="88%" y2="100%">
            <stop offset="0%" stopColor="rgba(165, 243, 252, 0.055)" />
            <stop offset="35%" stopColor="rgba(255, 255, 255, 0.015)" />
            <stop offset="68%" stopColor="rgba(0, 0, 0, 0)" />
            <stop offset="100%" stopColor="rgba(165, 243, 252, 0.035)" />
          </linearGradient>

          {/* Subtle inner rim shadow for physical eye-relief depth */}
          <radialGradient id="lens-edge-vignette" cx="50%" cy="50%" r="54%">
            <stop offset="76%" stopColor="rgba(0,0,0,0)" />
            <stop offset="95%" stopColor="rgba(0,0,0,0.22)" />
            <stop offset="100%" stopColor="rgba(0,0,0,0.48)" />
          </radialGradient>

          {/* Right-temple waveguide micro-projector light bleed hint */}
          <radialGradient id="waveguide-coupler-glow" cx="100%" cy="46%" r="36%">
            <stop offset="0%" stopColor={prismGlowColor} />
            <stop offset="45%" stopColor="rgba(34,211,238,0.06)" />
            <stop offset="100%" stopColor="rgba(0,0,0,0)" />
          </radialGradient>
        </defs>

        {/* 1. Pure Black Surround Outside the Lenses */}
        <rect
          x="0"
          y="0"
          width="1600"
          height="900"
          fill="#000000"
          mask="url(#spectacles-lens-cutout)"
        />

        {/* 2. Ultra-Subtle Optical Glass Coating & Depth Vignette Inside Each Lens */}
        <path d={leftLensPath} fill="url(#ar-lens-sheen)" />
        <path d={leftLensPath} fill="url(#lens-edge-vignette)" />
        <path d={rightLensPath} fill="url(#ar-lens-sheen)" />
        <path d={rightLensPath} fill="url(#lens-edge-vignette)" />
        {/* Subtle right-lens waveguide coupler optical reflection */}
        <path d={rightLensPath} fill="url(#waveguide-coupler-glow)" />

        {/* 3. Sculpted Dark Acetate Spectacles Frame Body (visible silhouette against pure black) */}
        <rect
          x="0"
          y="0"
          width="1600"
          height="900"
          fill="url(#acetate-grad)"
          mask="url(#spectacles-frame-body-mask)"
        />

        {/* Subtle temple arm stubs extending horizontally into darkness */}
        <path
          d="M 0 186 L 68 180 L 60 282 L 0 264 Z"
          fill="#0c0e14"
          opacity="0.92"
        />
        <path
          d="M 1600 186 L 1532 180 L 1540 282 L 1600 264 Z"
          fill="#0c0e14"
          opacity="0.92"
        />

        {/* 4. Subtle Outer Frame Contour Highlight so the spectacles silhouette pops gently on black */}
        <path
          d={outerFramePath}
          fill="none"
          stroke="rgba(255, 255, 255, 0.09)"
          strokeWidth="2"
        />

        {/* 5. Crisp Inner Acetate Lens Bevel Highlights (POV realism) */}
        <path
          d={leftLensPath}
          fill="none"
          stroke="rgba(255, 255, 255, 0.17)"
          strokeWidth="2.2"
        />
        <path
          d={rightLensPath}
          fill="none"
          stroke="rgba(255, 255, 255, 0.17)"
          strokeWidth="2.2"
        />

        {/* Subtle recessed dark inner rim depth */}
        <path
          d={leftLensPath}
          fill="none"
          stroke="rgba(0, 0, 0, 0.8)"
          strokeWidth="7"
          opacity="0.65"
        />
        <path
          d={rightLensPath}
          fill="none"
          stroke="rgba(0, 0, 0, 0.8)"
          strokeWidth="7"
          opacity="0.65"
        />

        {/* Subtle Nose-Bridge & Inner Nose-Pad Contours */}
        <path
          d="M 756 232 Q 800 218 844 232"
          fill="none"
          stroke="rgba(255, 255, 255, 0.1)"
          strokeWidth="1.5"
        />
        <ellipse
          cx="738"
          cy="355"
          rx="11"
          ry="34"
          transform="rotate(-8 738 355)"
          fill="#141821"
          stroke="rgba(255,255,255,0.09)"
          strokeWidth="1"
          opacity="0.78"
        />
        <ellipse
          cx="862"
          cy="355"
          rx="11"
          ry="34"
          transform="rotate(8 862 355)"
          fill="#141821"
          stroke="rgba(255,255,255,0.09)"
          strokeWidth="1"
          opacity="0.78"
        />

        {/* Tiny subtle right-temple micro-projector emitter indicator on inner right bevel */}
        <line
          x1="1488"
          y1="382"
          x2="1488"
          y2="462"
          stroke={prismGlowColor}
          strokeWidth="2.5"
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
}
