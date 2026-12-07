/**
 * 15 类全学科参数化动图模板注册表（8 类物理/经典模板 + geo_scene 通用声明式几何引擎 + 6 类数学高频模板）
 */
import conicLine from './conic-line.js';
import paramCurve from './param-curve.js';
import magneticCircle from './magnetic-circle.js';
import blockBoard from './block-board.js';
import circularCritical from './circular-critical.js';
import waveShift from './wave-shift.js';
import forceTriangle from './force-triangle.js';
import rodCutting from './rod-cutting.js';
import geoScene from './geo-scene.js';
import slopePivotLine from './slope-pivot-line.js';
import derivativeTangent from './derivative-tangent.js';
import movingPointLocus from './moving-point-locus.js';
import geometryRotate from './geometry-rotate.js';
import solid3dSection from './solid-3d-section.js';
import trigUnitCircle from './trig-unit-circle.js';

export const VISUAL_TEMPLATES = [
  conicLine,
  paramCurve,
  magneticCircle,
  blockBoard,
  circularCritical,
  waveShift,
  forceTriangle,
  rodCutting,
  geoScene,
  slopePivotLine,
  derivativeTangent,
  movingPointLocus,
  geometryRotate,
  solid3dSection,
  trigUnitCircle,
];

const MAP = new Map(VISUAL_TEMPLATES.map((t) => [t.id, t]));

export function getVisualTemplate(id) {
  return MAP.get(id) || null;
}
