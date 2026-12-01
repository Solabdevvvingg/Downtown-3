import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import * as d3 from 'd3';
import { Box, RotateCcw, Shirt, Shuffle, Sparkles, X } from 'lucide-react';
import {
  AVATAR_ACCENT_PRESETS,
  DEFAULT_AVATAR_CUSTOMISATION,
  sanitizeJerseyName,
} from '../game/storage';
import {
  AvatarCustomisation,
  AvatarEyewearStyle,
  AvatarHeadbandStyle,
  AvatarKneePadStyle,
  AvatarSleeveStyle,
  AvatarWristbandStyle,
  BallSkinId,
} from '../game/types';
import { ThreeAvatarPreview } from './three/ThreeAvatarPreview';

interface AvatarCustomiseModalProps {
  customisation: AvatarCustomisation;
  playerName: string;
  ballSkin?: BallSkinId;
  onChange: (next: AvatarCustomisation) => void;
  onClose: () => void;
}

type AccessorySlot =
  | 'headbandStyle'
  | 'eyewear'
  | 'shootingSleeve'
  | 'wristbands'
  | 'kneeSleeves'
  | 'jersey';

const HEADBAND_OPTIONS: { value: AvatarHeadbandStyle; label: string }[] = [
  { value: 'CLASSIC', label: 'Classic Tie' },
  { value: 'WIDE', label: 'Wide Band' },
  { value: 'NONE', label: 'Bare' },
];

const EYEWEAR_OPTIONS: { value: AvatarEyewearStyle; label: string }[] = [
  { value: 'NONE', label: 'None' },
  { value: 'VISOR', label: 'Speed Visor' },
  { value: 'GOGGLES', label: 'Pro Goggles' },
];

const SLEEVE_OPTIONS: { value: AvatarSleeveStyle; label: string }[] = [
  { value: 'FULL', label: 'Full Arm' },
  { value: 'FOREARM', label: 'Forearm' },
  { value: 'NONE', label: 'Bare' },
];

const WRISTBAND_OPTIONS: { value: AvatarWristbandStyle; label: string }[] = [
  { value: 'BOTH', label: 'Both Wrists' },
  { value: 'SHOOTING', label: 'Shooting' },
  { value: 'NONE', label: 'None' },
];

const KNEE_OPTIONS: { value: AvatarKneePadStyle; label: string }[] = [
  { value: 'BOTH', label: 'Both Knees' },
  { value: 'SINGLE', label: 'Right Only' },
  { value: 'NONE', label: 'None' },
];

const JERSEY_NUMBER_PRESETS = ['0', '1', '3', '7', '11', '23', '30', '99'];

function computeLoadoutAxes(cfg: AvatarCustomisation): { axis: string; score: number }[] {
  const headgear = cfg.headbandStyle === 'CLASSIC' ? 92 : cfg.headbandStyle === 'WIDE' ? 84 : 25;
  const optics = cfg.eyewear === 'GOGGLES' ? 95 : cfg.eyewear === 'VISOR' ? 88 : 22;
  const armGear =
    (cfg.shootingSleeve === 'FULL' ? 68 : cfg.shootingSleeve === 'FOREARM' ? 46 : 12) +
    (cfg.wristbands === 'BOTH' ? 30 : cfg.wristbands === 'SHOOTING' ? 20 : 0);
  const legGuard = cfg.kneeSleeves === 'BOTH' ? 94 : cfg.kneeSleeves === 'SINGLE' ? 64 : 20;
  const equippedCount =
    (cfg.headbandStyle !== 'NONE' ? 1 : 0) +
    (cfg.eyewear !== 'NONE' ? 1 : 0) +
    (cfg.shootingSleeve !== 'NONE' ? 1 : 0) +
    (cfg.wristbands !== 'NONE' ? 1 : 0) +
    (cfg.kneeSleeves !== 'NONE' ? 1 : 0);
  const flair = Math.min(100, 32 + equippedCount * 12 + (cfg.jerseyNumber !== '3' ? 8 : 0));

  return [
    { axis: 'Headgear', score: headgear },
    { axis: 'Optics', score: optics },
    { axis: 'Arm Armor', score: Math.min(100, armGear) },
    { axis: 'Leg Guard', score: legGuard },
    { axis: 'Court Drip', score: flair },
  ];
}

export const AvatarCustomiseModal: React.FC<AvatarCustomiseModalProps> = ({
  customisation,
  playerName,
  ballSkin = 'classic_leather',
  onChange,
  onClose,
}) => {
  const [focusedSlot, setFocusedSlot] = useState<AccessorySlot>('headbandStyle');
  const [stageView, setStageView] = useState<'3D' | 'BLUEPRINT'>('3D');
  const [blueprintWidth, setBlueprintWidth] = useState(280);
  const [radarWidth, setRadarWidth] = useState(250);

  const blueprintWrapRef = useRef<HTMLDivElement | null>(null);
  const blueprintSvgRef = useRef<SVGSVGElement | null>(null);
  const radarWrapRef = useRef<HTMLDivElement | null>(null);
  const radarSvgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    const bpEl = blueprintWrapRef.current;
    const rdEl = radarWrapRef.current;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        if (w <= 0) continue;
        if (entry.target === bpEl) setBlueprintWidth(w);
        if (entry.target === rdEl) setRadarWidth(w);
      }
    });
    if (bpEl) ro.observe(bpEl);
    if (rdEl) ro.observe(rdEl);
    return () => ro.disconnect();
  }, [stageView]);

  const loadoutAxes = useMemo(() => computeLoadoutAxes(customisation), [customisation]);

  const cleanPlayerName = useMemo(
    () => sanitizeJerseyName(playerName).trim() || 'METRO',
    [playerName]
  );

  const resolvedJerseyName = useMemo(
    () => sanitizeJerseyName(customisation.jerseyName).trim() || cleanPlayerName,
    [customisation.jerseyName, cleanPlayerName]
  );

  const activeGearCount = useMemo(() => {
    let count = 0;
    if (customisation.headbandStyle !== 'NONE') count++;
    if (customisation.eyewear !== 'NONE') count++;
    if (customisation.shootingSleeve !== 'NONE') count++;
    if (customisation.wristbands !== 'NONE') count++;
    if (customisation.kneeSleeves !== 'NONE') count++;
    return count;
  }, [customisation]);

  // D3.js Interactive Shooter Avatar Blueprint SVG
  useEffect(() => {
    const svgEl = blueprintSvgRef.current;
    if (!svgEl) return;

    const width = Math.max(230, blueprintWidth);
    const height = 290;
    const cx = width * 0.5;
    const accent = customisation.accentColor;

    const svg = d3
      .select(svgEl)
      .attr('viewBox', `0 0 ${width} ${height}`)
      .attr('width', width)
      .attr('height', height);
    svg.selectAll('*').remove();

    const defs = svg.append('defs');
    const spotGrad = defs
      .append('radialGradient')
      .attr('id', 'avatar-bp-glow')
      .attr('cx', '50%')
      .attr('cy', '48%')
      .attr('r', '52%');
    spotGrad.append('stop').attr('offset', '0%').attr('stop-color', accent).attr('stop-opacity', 0.22);
    spotGrad.append('stop').attr('offset', '100%').attr('stop-color', '#05070B').attr('stop-opacity', 0);

    // Subtle tactical court blueprint grid
    const gridG = svg.append('g').attr('opacity', 0.24);
    for (let x = 20; x < width; x += 24) {
      gridG
        .append('line')
        .attr('x1', x)
        .attr('y1', 8)
        .attr('x2', x)
        .attr('y2', height - 8)
        .attr('stroke', 'rgba(255,255,255,0.12)')
        .attr('stroke-width', 1);
    }
    for (let y = 16; y < height; y += 24) {
      gridG
        .append('line')
        .attr('x1', 10)
        .attr('y1', y)
        .attr('x2', width - 10)
        .attr('y2', y)
        .attr('stroke', 'rgba(255,255,255,0.12)')
        .attr('stroke-width', 1);
    }

    svg
      .append('ellipse')
      .attr('cx', cx)
      .attr('cy', 150)
      .attr('rx', 86)
      .attr('ry', 112)
      .attr('fill', 'url(#avatar-bp-glow)');

    // Floor shadow ellipse
    svg
      .append('ellipse')
      .attr('cx', cx)
      .attr('cy', 266)
      .attr('rx', 46)
      .attr('ry', 8)
      .attr('fill', 'rgba(0,0,0,0.65)')
      .attr('stroke', accent)
      .attr('stroke-opacity', 0.35)
      .attr('stroke-width', 1);

    const rig = svg.append('g');

    // Legs (skin)
    const legPoints: [number, number][][] = [
      [
        [cx - 14, 168],
        [cx - 17, 212],
        [cx - 19, 250],
      ],
      [
        [cx + 14, 168],
        [cx + 17, 212],
        [cx + 19, 250],
      ],
    ];
    const limbLine = d3
      .line<[number, number]>()
      .x((d) => d[0])
      .y((d) => d[1])
      .curve(d3.curveCatmullRom);

    for (const pts of legPoints) {
      rig
        .append('path')
        .attr('d', limbLine(pts) ?? '')
        .attr('fill', 'none')
        .attr('stroke', '#5C3C2E')
        .attr('stroke-width', 12)
        .attr('stroke-linecap', 'round');
    }

    // Socks + Sneakers
    for (const side of [-1, 1]) {
      const lx = cx + side * 18.5;
      rig
        .append('rect')
        .attr('x', lx - 6.5)
        .attr('y', 231)
        .attr('width', 13)
        .attr('height', 19)
        .attr('rx', 3)
        .attr('fill', '#F8FAFC');
      rig
        .append('rect')
        .attr('x', lx - 6.5)
        .attr('y', 234)
        .attr('width', 13)
        .attr('height', 3)
        .attr('fill', accent);
      rig
        .append('rect')
        .attr('x', lx - 9)
        .attr('y', 249)
        .attr('width', 18)
        .attr('height', 10)
        .attr('rx', 3)
        .attr('fill', '#0F172A')
        .attr('stroke', '#F8FAFC')
        .attr('stroke-width', 1);
      rig
        .append('rect')
        .attr('x', lx - 9)
        .attr('y', 257)
        .attr('width', 18)
        .attr('height', 3.5)
        .attr('rx', 1.5)
        .attr('fill', accent);
    }

    // Knee sleeves
    if (customisation.kneeSleeves !== 'NONE') {
      const kneeSides = customisation.kneeSleeves === 'BOTH' ? [-1, 1] : [1];
      for (const side of kneeSides) {
        const kx = cx + side * 17;
        rig
          .append('rect')
          .attr('x', kx - 7.5)
          .attr('y', 202)
          .attr('width', 15)
          .attr('height', 20)
          .attr('rx', 4)
          .attr('fill', '#0D131F')
          .attr('stroke', accent)
          .attr('stroke-opacity', 0.65)
          .attr('stroke-width', 1.2);
      }
    }

    // Shorts
    rig
      .append('path')
      .attr(
        'd',
        `M ${cx - 25} 145 L ${cx + 25} 145 L ${cx + 29} 191 L ${cx + 4} 191 L ${cx} 170 L ${cx - 4} 191 L ${cx - 29} 191 Z`
      )
      .attr('fill', '#0F172A')
      .attr('stroke', '#334155')
      .attr('stroke-width', 1.2);
    rig
      .append('rect')
      .attr('x', cx - 25)
      .attr('y', 143)
      .attr('width', 50)
      .attr('height', 4.5)
      .attr('fill', accent);
    rig
      .append('rect')
      .attr('x', cx - 29)
      .attr('y', 187)
      .attr('width', 25)
      .attr('height', 4)
      .attr('fill', accent);
    rig
      .append('rect')
      .attr('x', cx + 4)
      .attr('y', 187)
      .attr('width', 25)
      .attr('height', 4)
      .attr('fill', accent);

    // Arms (Left guide arm + Right shooting arm)
    const leftArmPts: [number, number][] = [
      [cx - 28, 84],
      [cx - 42, 118],
      [cx - 38, 150],
    ];
    const rightArmPts: [number, number][] = [
      [cx + 28, 84],
      [cx + 43, 117],
      [cx + 39, 150],
    ];

    rig
      .append('path')
      .attr('d', limbLine(leftArmPts) ?? '')
      .attr('fill', 'none')
      .attr('stroke', '#5C3C2E')
      .attr('stroke-width', 10)
      .attr('stroke-linecap', 'round');

    rig
      .append('path')
      .attr('d', limbLine(rightArmPts) ?? '')
      .attr('fill', 'none')
      .attr('stroke', '#5C3C2E')
      .attr('stroke-width', 10)
      .attr('stroke-linecap', 'round');

    // Shooting sleeve on Right arm (viewer's right side)
    if (customisation.shootingSleeve !== 'NONE') {
      const sleevePts: [number, number][] =
        customisation.shootingSleeve === 'FULL'
          ? [
              [cx + 33, 94],
              [cx + 43, 117],
              [cx + 39, 146],
            ]
          : [
              [cx + 42, 117],
              [cx + 39, 146],
            ];
      rig
        .append('path')
        .attr('d', limbLine(sleevePts) ?? '')
        .attr('fill', 'none')
        .attr('stroke', '#0D131F')
        .attr('stroke-width', 12)
        .attr('stroke-linecap', 'round');

      if (customisation.shootingSleeve === 'FULL') {
        rig
          .append('circle')
          .attr('cx', cx + 33)
          .attr('cy', 95)
          .attr('r', 6.5)
          .attr('fill', 'none')
          .attr('stroke', accent)
          .attr('stroke-width', 2.2);
      }
    }

    // Wristbands
    if (customisation.wristbands !== 'NONE') {
      rig
        .append('rect')
        .attr('x', cx + 33)
        .attr('y', 142)
        .attr('width', 12)
        .attr('height', 8)
        .attr('rx', 2.5)
        .attr('fill', accent)
        .attr('stroke', '#05070B')
        .attr('stroke-width', 1);
      if (customisation.wristbands === 'BOTH') {
        rig
          .append('rect')
          .attr('x', cx - 44)
          .attr('y', 142)
          .attr('width', 12)
          .attr('height', 8)
          .attr('rx', 2.5)
          .attr('fill', accent)
          .attr('stroke', '#05070B')
          .attr('stroke-width', 1);
      }
    }

    // Jersey Torso
    rig
      .append('path')
      .attr(
        'd',
        `M ${cx - 29} 78 Q ${cx} 70 ${cx + 29} 78 L ${cx + 24} 145 L ${cx - 24} 145 Z`
      )
      .attr('fill', '#111827')
      .attr('stroke', accent)
      .attr('stroke-width', 1.6);

    // Side stripes + collar V
    rig
      .append('path')
      .attr('d', `M ${cx - 10} 75 L ${cx} 84 L ${cx + 10} 75`)
      .attr('fill', 'none')
      .attr('stroke', '#F8FAFC')
      .attr('stroke-width', 2);

    rig
      .append('rect')
      .attr('x', cx - 25)
      .attr('y', 138)
      .attr('width', 50)
      .attr('height', 5)
      .attr('fill', accent);

    // Jersey Nameplate right above Number
    rig
      .append('text')
      .attr('x', cx)
      .attr('y', 95)
      .attr('text-anchor', 'middle')
      .attr('fill', '#F8FAFC')
      .attr('stroke', accent)
      .attr('stroke-width', 0.75)
      .attr('paint-order', 'stroke')
      .style('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
      .style('font-weight', '900')
      .style('letter-spacing', '0.04em')
      .style(
        'font-size',
        resolvedJerseyName.length > 10
          ? '6.8px'
          : resolvedJerseyName.length > 7
            ? '7.8px'
            : '8.8px'
      )
      .text(resolvedJerseyName);

    // Jersey Number
    rig
      .append('text')
      .attr('x', cx)
      .attr('y', 123)
      .attr('text-anchor', 'middle')
      .attr('fill', '#FFFFFF')
      .attr('stroke', accent)
      .attr('stroke-width', 1.2)
      .attr('paint-order', 'stroke')
      .style('font-family', 'Inter, system-ui, sans-serif')
      .style('font-weight', '900')
      .style('font-size', customisation.jerseyNumber.length >= 2 ? '24px' : '27px')
      .text(customisation.jerseyNumber || '3');

    // Neck & Head
    rig
      .append('rect')
      .attr('x', cx - 6.5)
      .attr('y', 62)
      .attr('width', 13)
      .attr('height', 15)
      .attr('rx', 4)
      .attr('fill', '#4A3126');

    rig
      .append('ellipse')
      .attr('cx', cx)
      .attr('cy', 45)
      .attr('rx', 19)
      .attr('ry', 22)
      .attr('fill', '#4A3126');

    // Hair fade cap
    rig
      .append('path')
      .attr('d', `M ${cx - 19} 40 Q ${cx} 17 ${cx + 19} 40 L ${cx + 18} 32 Q ${cx} 14 ${cx - 18} 32 Z`)
      .attr('fill', '#0B0F17');
    rig
      .append('path')
      .attr('d', `M ${cx - 18.5} 37 Q ${cx} 19 ${cx + 18.5} 37`)
      .attr('fill', '#0B0F17');

    // Headband
    if (customisation.headbandStyle !== 'NONE') {
      const bandH = customisation.headbandStyle === 'WIDE' ? 11 : 6.5;
      rig
        .append('rect')
        .attr('x', cx - 20)
        .attr('y', 32 - bandH * 0.5)
        .attr('width', 40)
        .attr('height', bandH)
        .attr('rx', 3)
        .attr('fill', accent);
      rig
        .append('rect')
        .attr('x', cx - 4)
        .attr('y', 30)
        .attr('width', 8)
        .attr('height', 4)
        .attr('rx', 1)
        .attr('fill', '#F8FAFC');

      if (customisation.headbandStyle === 'CLASSIC') {
        rig
          .append('path')
          .attr('d', `M ${cx + 19} 32 L ${cx + 30} 37 M ${cx + 19} 34 L ${cx + 28} 44`)
          .attr('stroke', accent)
          .attr('stroke-width', 3)
          .attr('stroke-linecap', 'round');
      }
    }

    // Eyewear
    if (customisation.eyewear === 'VISOR') {
      rig
        .append('rect')
        .attr('x', cx - 16)
        .attr('y', 40)
        .attr('width', 32)
        .attr('height', 9)
        .attr('rx', 4)
        .attr('fill', 'rgba(11,18,32,0.92)')
        .attr('stroke', accent)
        .attr('stroke-width', 1.6);
      rig
        .append('line')
        .attr('x1', cx - 12)
        .attr('y1', 42.5)
        .attr('x2', cx + 10)
        .attr('y2', 42.5)
        .attr('stroke', '#FFFFFF')
        .attr('stroke-opacity', 0.45)
        .attr('stroke-width', 1.2);
    } else if (customisation.eyewear === 'GOGGLES') {
      for (const side of [-1, 1]) {
        rig
          .append('circle')
          .attr('cx', cx + side * 7.5)
          .attr('cy', 45)
          .attr('r', 5.8)
          .attr('fill', 'rgba(11,18,32,0.92)')
          .attr('stroke', accent)
          .attr('stroke-width', 1.7);
      }
      rig
        .append('line')
        .attr('x1', cx - 2)
        .attr('y1', 45)
        .attr('x2', cx + 2)
        .attr('y2', 45)
        .attr('stroke', accent)
        .attr('stroke-width', 2);
    }

    // Interactive D3 Accessory Slot Hotspots + Callout Lines
    const hotspots: {
      slot: AccessorySlot;
      label: string;
      anchor: [number, number];
      badge: [number, number];
      align: 'start' | 'end';
    }[] = [
      { slot: 'headbandStyle', label: 'HEAD', anchor: [cx - 20, 32], badge: [16, 26], align: 'start' },
      { slot: 'eyewear', label: 'OPTICS', anchor: [cx + 16, 45], badge: [width - 16, 42], align: 'end' },
      { slot: 'jersey', label: 'TRIM', anchor: [cx - 26, 108], badge: [16, 104], align: 'start' },
      { slot: 'shootingSleeve', label: 'SLEEVE', anchor: [cx + 43, 117], badge: [width - 16, 114], align: 'end' },
      { slot: 'wristbands', label: 'WRIST', anchor: [cx + 42, 146], badge: [width - 16, 152], align: 'end' },
      { slot: 'kneeSleeves', label: 'KNEE', anchor: [cx - 22, 212], badge: [16, 212], align: 'start' },
    ];

    const hsG = svg.append('g');
    const nodes = hsG
      .selectAll<SVGGElement, (typeof hotspots)[number]>('g.slot-node')
      .data(hotspots)
      .enter()
      .append('g')
      .attr('class', 'slot-node')
      .style('cursor', 'pointer')
      .on('click', (_ev, d) => setFocusedSlot(d.slot));

    nodes
      .append('line')
      .attr('x1', (d) => d.anchor[0])
      .attr('y1', (d) => d.anchor[1])
      .attr('x2', (d) => (d.align === 'start' ? d.badge[0] + 44 : d.badge[0] - 48))
      .attr('y2', (d) => d.badge[1])
      .attr('stroke', (d) => (focusedSlot === d.slot ? accent : 'rgba(255,255,255,0.3)'))
      .attr('stroke-width', (d) => (focusedSlot === d.slot ? 1.5 : 1))
      .attr('stroke-dasharray', '3,2');

    nodes
      .append('circle')
      .attr('cx', (d) => d.anchor[0])
      .attr('cy', (d) => d.anchor[1])
      .attr('r', (d) => (focusedSlot === d.slot ? 4.2 : 3))
      .attr('fill', (d) => (focusedSlot === d.slot ? accent : '#05070B'))
      .attr('stroke', (d) => (focusedSlot === d.slot ? '#FFFFFF' : accent))
      .attr('stroke-width', 1.4);

    nodes
      .append('text')
      .attr('x', (d) => d.badge[0])
      .attr('y', (d) => d.badge[1] + 3.5)
      .attr('text-anchor', (d) => d.align)
      .attr('fill', (d) => (focusedSlot === d.slot ? accent : '#CBD5E1'))
      .style('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
      .style('font-size', '9.5px')
      .style('font-weight', '700')
      .text((d) => d.label);
  }, [blueprintWidth, customisation, focusedSlot, stageView, resolvedJerseyName]);

  // D3.js Radial Gear Loadout Spectrum Chart
  useEffect(() => {
    const svgEl = radarSvgRef.current;
    if (!svgEl) return;

    const width = Math.max(210, radarWidth);
    const height = 196;
    const cx = width * 0.5;
    const cy = height * 0.52;
    const maxR = Math.min(width, height) * 0.32;
    const count = loadoutAxes.length;
    const angleSlice = (Math.PI * 2) / count;
    const accent = customisation.accentColor;

    const svg = d3
      .select(svgEl)
      .attr('viewBox', `0 0 ${width} ${height}`)
      .attr('width', width)
      .attr('height', height);
    svg.selectAll('*').remove();

    const rScale = d3.scaleLinear().domain([0, 100]).range([0, maxR]);
    const g = svg.append('g').attr('transform', `translate(${cx},${cy})`);

    // Concentric pentagon reference rings
    const levels = [25, 50, 75, 100];
    const radialLine = d3
      .lineRadial<number>()
      .angle((_, i) => i * angleSlice)
      .radius((d) => rScale(d))
      .curve(d3.curveLinearClosed);

    for (const lv of levels) {
      const ringData = Array.from({ length: count }, () => lv);
      g.append('path')
        .attr('d', radialLine(ringData) ?? '')
        .attr('fill', lv === 100 ? 'rgba(255,255,255,0.03)' : 'none')
        .attr('stroke', 'rgba(255,255,255,0.14)')
        .attr('stroke-width', 1);
    }

    // Spoke lines & labels
    loadoutAxes.forEach((d, i) => {
      const ang = i * angleSlice - Math.PI / 2;
      const x2 = Math.cos(ang) * maxR;
      const y2 = Math.sin(ang) * maxR;
      g.append('line')
        .attr('x1', 0)
        .attr('y1', 0)
        .attr('x2', x2)
        .attr('y2', y2)
        .attr('stroke', 'rgba(255,255,255,0.16)')
        .attr('stroke-width', 1);

      const lx = Math.cos(ang) * (maxR + 18);
      const ly = Math.sin(ang) * (maxR + 14);
      g.append('text')
        .attr('x', lx)
        .attr('y', ly + 3)
        .attr('text-anchor', Math.abs(lx) < 8 ? 'middle' : lx > 0 ? 'start' : 'end')
        .attr('fill', '#E2E8F0')
        .style('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
        .style('font-size', '9.5px')
        .style('font-weight', '700')
        .text(d.axis.toUpperCase());
    });

    // Data polygon
    const values = loadoutAxes.map((d) => d.score);
    const polyPath = radialLine(values) ?? '';
    g.append('path')
      .attr('d', polyPath)
      .attr('fill', accent)
      .attr('fill-opacity', 0.24)
      .attr('stroke', accent)
      .attr('stroke-width', 2);

    // Data vertices
    loadoutAxes.forEach((d, i) => {
      const ang = i * angleSlice - Math.PI / 2;
      const rr = rScale(d.score);
      g.append('circle')
        .attr('cx', Math.cos(ang) * rr)
        .attr('cy', Math.sin(ang) * rr)
        .attr('r', 3.5)
        .attr('fill', '#05070B')
        .attr('stroke', accent)
        .attr('stroke-width', 2);
    });
  }, [radarWidth, loadoutAxes, customisation.accentColor]);

  const handleRandomize = () => {
    const pick = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];
    onChange({
      headbandStyle: pick(HEADBAND_OPTIONS).value,
      eyewear: pick(EYEWEAR_OPTIONS).value,
      shootingSleeve: pick(SLEEVE_OPTIONS).value,
      wristbands: pick(WRISTBAND_OPTIONS).value,
      kneeSleeves: pick(KNEE_OPTIONS).value,
      accentColor: pick(AVATAR_ACCENT_PRESETS).hex,
      jerseyNumber: pick(JERSEY_NUMBER_PRESETS),
      jerseyName: customisation.jerseyName,
    });
  };

  const renderSegmentedGroup = <T extends string>(
    slot: AccessorySlot,
    title: string,
    subtitle: string,
    options: { value: T; label: string }[],
    currentValue: T,
    onSelect: (val: T) => void
  ) => {
    const isFocused = focusedSlot === slot;
    return (
      <div
        onMouseEnter={() => setFocusedSlot(slot)}
        className={`p-3 rounded-[4px] border transition-colors ${
          isFocused
            ? 'bg-[#05070B] border-[#00ffaa]/75'
            : 'bg-[#05070B] border-white/25'
        }`}
      >
        <div className="flex items-center justify-between gap-2 mb-2">
          <span className="text-xs font-bold text-[#FFFFFF]">{title}</span>
          <span className="font-mono text-[10px] font-semibold text-[#CBD5E1]">{subtitle}</span>
        </div>
        <div className="grid grid-cols-3 gap-1.5" role="group" aria-label={title}>
          {options.map((opt) => {
            const active = currentValue === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  setFocusedSlot(slot);
                  onSelect(opt.value);
                }}
                aria-pressed={active}
                className={`min-h-[44px] px-2 py-1.5 rounded-[2px] border font-mono text-[11px] font-bold uppercase tracking-wide transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#00ffaa] border-[#00ffaa] text-[#05070B]'
                    : 'bg-[#141824] border-white/25 text-[#FFFFFF] hover:border-white/60'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      className="fixed inset-0 z-30 flex items-center justify-center bg-[#07090E]/95 p-3 sm:p-5 overflow-y-auto overscroll-contain"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 8 }}
        transition={{ type: 'spring', stiffness: 360, damping: 28 }}
        className="w-full max-w-4xl max-h-[calc(100dvh-1.5rem)] flex flex-col bg-[#0A0D14] border border-white/35 rounded-[4px] overflow-hidden shadow-2xl my-auto"
        role="dialog"
        aria-modal="true"
        aria-label="Customise Avatar Accessories"
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-white/25 bg-[#05070B] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="w-9 h-9 rounded-[4px] bg-[#101520] border border-white/30 flex items-center justify-center shrink-0"
              style={{ color: customisation.accentColor }}
            >
              <Shirt className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <div className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[#00ffaa]">
                Avatar Kit · {playerName}
              </div>
              <h2 className="font-display text-lg sm:text-xl font-extrabold uppercase tracking-tight text-[#FFFFFF] leading-none mt-0.5 truncate">
                Customise Shooter
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleRandomize}
              className="min-h-[44px] px-3 py-1.5 rounded-[2px] bg-[#141824] hover:bg-[#1E2434] border border-white/30 hover:border-[#00ffaa] text-[#FFFFFF] font-mono text-[11px] font-bold uppercase tracking-wider inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Shuffle className="w-3.5 h-3.5 text-[#00ffaa]" />
              <span className="hidden sm:inline">Randomize</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Customise window"
              className="w-11 h-11 rounded-[2px] bg-[#141824] hover:bg-[#1E2434] border border-white/30 text-[#FFFFFF] flex items-center justify-center transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Left Stage: Live Three.js 3D Model / D3.js Interactive Blueprint + D3.js Loadout Radar */}
            <div className="lg:col-span-5 space-y-3">
              <div className="bg-[#05070B] border border-white/30 rounded-[4px] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                  <div className="flex items-center gap-1" role="tablist" aria-label="Avatar preview mode">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={stageView === '3D'}
                      onClick={() => setStageView('3D')}
                      className={`min-h-[34px] px-2.5 py-1 rounded-[2px] border font-mono text-[10px] font-bold uppercase tracking-wider inline-flex items-center gap-1 transition-colors cursor-pointer ${
                        stageView === '3D'
                          ? 'bg-[#00ffaa] border-[#00ffaa] text-[#05070B]'
                          : 'bg-[#141824] border-white/25 text-[#FFFFFF] hover:border-white/55'
                      }`}
                    >
                      <Box className="w-3 h-3" />
                      <span>3D Model</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={stageView === 'BLUEPRINT'}
                      onClick={() => setStageView('BLUEPRINT')}
                      className={`min-h-[34px] px-2.5 py-1 rounded-[2px] border font-mono text-[10px] font-bold uppercase tracking-wider inline-flex items-center gap-1 transition-colors cursor-pointer ${
                        stageView === 'BLUEPRINT'
                          ? 'bg-[#00ffaa] border-[#00ffaa] text-[#05070B]'
                          : 'bg-[#141824] border-white/25 text-[#FFFFFF] hover:border-white/55'
                      }`}
                    >
                      <span>D3 Blueprint</span>
                    </button>
                  </div>
                  <span className="font-mono text-[10px] font-semibold text-[#CBD5E1] tabular-nums">
                    {activeGearCount}/5 Gear · {resolvedJerseyName} #{customisation.jerseyNumber}
                  </span>
                </div>

                {stageView === '3D' ? (
                  <ThreeAvatarPreview
                    customisation={customisation}
                    playerName={playerName}
                    ballSkin={ballSkin}
                    focusedSlot={focusedSlot}
                  />
                ) : (
                  <>
                    <div ref={blueprintWrapRef} className="w-full overflow-hidden">
                      <svg ref={blueprintSvgRef} className="block w-full h-auto select-none" />
                    </div>
                    <p className="font-mono text-[10px] text-[#CBD5E1] text-center mt-1">
                      Tap any blueprint node to inspect or customize that slot.
                    </p>
                  </>
                )}
              </div>

              <div className="bg-[#05070B] border border-white/30 rounded-[4px] p-3">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[#F8FAFC] flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-[#00ffaa]" />
                    <span>Gear Coverage Profile</span>
                  </span>
                  <span className="font-mono text-[10px] font-bold text-[#00ffaa] tabular-nums">
                    D3 Telemetry
                  </span>
                </div>
                <div ref={radarWrapRef} className="w-full overflow-hidden">
                  <svg ref={radarSvgRef} className="block w-full h-auto select-none" />
                </div>
              </div>
            </div>

            {/* Right Controls: Accessories + Jersey Trim & Number */}
            <div className="lg:col-span-7 space-y-2.5">
              {renderSegmentedGroup(
                'headbandStyle',
                'Headgear',
                'Tie tails or sweatband',
                HEADBAND_OPTIONS,
                customisation.headbandStyle,
                (headbandStyle) => onChange({ ...customisation, headbandStyle })
              )}

              {renderSegmentedGroup(
                'eyewear',
                'Court Optics',
                'Tinted shield or goggles',
                EYEWEAR_OPTIONS,
                customisation.eyewear,
                (eyewear) => onChange({ ...customisation, eyewear })
              )}

              {renderSegmentedGroup(
                'shootingSleeve',
                'Shooting Arm Sleeve',
                'Right shooting arm',
                SLEEVE_OPTIONS,
                customisation.shootingSleeve,
                (shootingSleeve) => onChange({ ...customisation, shootingSleeve })
              )}

              {renderSegmentedGroup(
                'wristbands',
                'Wristbands',
                'Accent cuff bands',
                WRISTBAND_OPTIONS,
                customisation.wristbands,
                (wristbands) => onChange({ ...customisation, wristbands })
              )}

              {renderSegmentedGroup(
                'kneeSleeves',
                'Knee Compression Pads',
                'Joint support sleeves',
                KNEE_OPTIONS,
                customisation.kneeSleeves,
                (kneeSleeves) => onChange({ ...customisation, kneeSleeves })
              )}

              {/* Jersey Nameplate, Trim Color & Number */}
              <div
                onMouseEnter={() => setFocusedSlot('jersey')}
                className={`p-3 rounded-[4px] border transition-colors space-y-3 ${
                  focusedSlot === 'jersey'
                    ? 'bg-[#05070B] border-[#00ffaa]/75'
                    : 'bg-[#05070B] border-white/25'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#FFFFFF]">
                    Jersey Nameplate, # &amp; Trim
                  </span>
                  <span className="font-mono text-[10px] font-semibold text-[#CBD5E1]">
                    Back nameplate, jersey &amp; soles
                  </span>
                </div>

                {/* Color Swatches */}
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                  {AVATAR_ACCENT_PRESETS.map((preset) => {
                    const active = customisation.accentColor === preset.hex;
                    return (
                      <button
                        key={preset.hex}
                        type="button"
                        onClick={() => {
                          setFocusedSlot('jersey');
                          onChange({ ...customisation, accentColor: preset.hex });
                        }}
                        aria-pressed={active}
                        aria-label={`Select ${preset.label} trim color`}
                        className={`min-h-[44px] px-2 py-1.5 rounded-[2px] border flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#141824] border-[#FFFFFF] text-[#FFFFFF]'
                            : 'bg-[#0A0D14] border-white/25 text-[#CBD5E1] hover:border-white/60'
                        }`}
                      >
                        <span
                          className="w-3.5 h-3.5 rounded-full border border-white/40 shrink-0"
                          style={{ backgroundColor: preset.hex }}
                        />
                        <span className="font-mono text-[10px] font-bold truncate">
                          {preset.label.split(' ')[1] ?? preset.label}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Back Jersey Nameplate */}
                <div className="pt-2 border-t border-white/15 flex flex-wrap items-center gap-1.5">
                  <label
                    htmlFor="avatar-jersey-name"
                    className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#F8FAFC] mr-1"
                  >
                    Back Name
                  </label>
                  <input
                    id="avatar-jersey-name"
                    type="text"
                    maxLength={14}
                    placeholder={cleanPlayerName}
                    value={customisation.jerseyName}
                    onFocus={() => setFocusedSlot('jersey')}
                    onChange={(ev) => {
                      setFocusedSlot('jersey');
                      onChange({
                        ...customisation,
                        jerseyName: sanitizeJerseyName(ev.target.value),
                      });
                    }}
                    className="flex-1 min-w-[140px] min-h-[40px] px-2.5 rounded-[2px] bg-[#141824] border border-white/35 focus:border-[#00ffaa] outline-none font-mono text-xs font-bold uppercase tracking-wider text-[#FFFFFF] placeholder:text-[#64748B]"
                  />
                  <div className="flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setFocusedSlot('jersey');
                        onChange({ ...customisation, jerseyName: '' });
                      }}
                      aria-pressed={!customisation.jerseyName}
                      className={`min-h-[40px] px-2.5 rounded-[2px] border font-mono text-[10px] font-bold uppercase transition-colors cursor-pointer whitespace-nowrap ${
                        !customisation.jerseyName
                          ? 'bg-[#00ffaa] border-[#00ffaa] text-[#05070B]'
                          : 'bg-[#141824] border-white/25 text-[#FFFFFF] hover:border-white/60'
                      }`}
                    >
                      Auto ({cleanPlayerName.slice(0, 8)})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setFocusedSlot('jersey');
                        onChange({ ...customisation, jerseyName: cleanPlayerName });
                      }}
                      aria-pressed={customisation.jerseyName === cleanPlayerName}
                      className={`min-h-[40px] px-2.5 rounded-[2px] border font-mono text-[10px] font-bold uppercase transition-colors cursor-pointer whitespace-nowrap ${
                        customisation.jerseyName === cleanPlayerName
                          ? 'bg-[#00ffaa] border-[#00ffaa] text-[#05070B]'
                          : 'bg-[#141824] border-white/25 text-[#FFFFFF] hover:border-white/60'
                      }`}
                    >
                      Use Name
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setFocusedSlot('jersey');
                        onChange({ ...customisation, jerseyName: 'METRO' });
                      }}
                      aria-pressed={customisation.jerseyName === 'METRO'}
                      className={`min-h-[40px] px-2.5 rounded-[2px] border font-mono text-[10px] font-bold uppercase transition-colors cursor-pointer whitespace-nowrap ${
                        customisation.jerseyName === 'METRO'
                          ? 'bg-[#00ffaa] border-[#00ffaa] text-[#05070B]'
                          : 'bg-[#141824] border-white/25 text-[#FFFFFF] hover:border-white/60'
                      }`}
                    >
                      METRO
                    </button>
                  </div>
                </div>

                {/* Jersey Number */}
                <div className="pt-2 border-t border-white/15 flex flex-wrap items-center gap-1.5">
                  <label
                    htmlFor="avatar-jersey-number"
                    className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#F8FAFC] mr-1"
                  >
                    Jersey #
                  </label>
                  <input
                    id="avatar-jersey-number"
                    type="text"
                    inputMode="numeric"
                    maxLength={2}
                    value={customisation.jerseyNumber}
                    onFocus={() => setFocusedSlot('jersey')}
                    onChange={(ev) => {
                      setFocusedSlot('jersey');
                      const digits = ev.target.value.replace(/\D/g, '').slice(0, 2);
                      onChange({
                        ...customisation,
                        jerseyNumber: digits || '0',
                      });
                    }}
                    className="w-14 min-h-[40px] px-2 rounded-[2px] bg-[#141824] border border-white/35 focus:border-[#00ffaa] outline-none font-mono text-sm font-bold text-center text-[#FFFFFF] tabular-nums"
                  />
                  <div className="flex flex-wrap items-center gap-1 flex-1">
                    {JERSEY_NUMBER_PRESETS.map((num) => {
                      const active = customisation.jerseyNumber === num;
                      return (
                        <button
                          key={num}
                          type="button"
                          onClick={() => {
                            setFocusedSlot('jersey');
                            onChange({ ...customisation, jerseyNumber: num });
                          }}
                          aria-pressed={active}
                          className={`min-w-[36px] min-h-[40px] px-2 rounded-[2px] border font-mono text-xs font-bold tabular-nums transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#00ffaa] border-[#00ffaa] text-[#05070B]'
                              : 'bg-[#141824] border-white/25 text-[#FFFFFF] hover:border-white/60'
                          }`}
                        >
                          {num}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 border-t border-white/25 bg-[#05070B] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onChange({ ...DEFAULT_AVATAR_CUSTOMISATION })}
            className="min-h-[44px] px-3.5 py-2 rounded-[2px] bg-[#141824] hover:bg-[#1E2434] border border-white/30 font-mono text-xs font-bold uppercase tracking-wider text-[#FFFFFF] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5 text-[#00ffaa]" />
            <span>Reset Default Kit</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-6 py-2 rounded-[2px] bg-[#00ffaa] hover:bg-[#33ffbb] text-[#05070B] font-sans text-sm font-extrabold uppercase tracking-wider transition-colors cursor-pointer"
          >
            Save &amp; Return
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
};
