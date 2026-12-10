import type { Vec2 } from '../math/vec2.js';

/** Spec ch. 9. Coordinates in the field frame (x = u along AB, y = v to the left), metres. Lines are line centres. */
export type Primitive =
  | { kind: 'line'; id: string; p0: Vec2; p1: Vec2 }
  /** a0→a1, CCW if a1 > a0. */
  | { kind: 'arc'; id: string; c: Vec2; r: number; a0: number; a1: number }
  | { kind: 'dot'; id: string; p: Vec2; r: number };

export type GrassTemplateId = 'futsal' | 'soccer' | 'tennis' | 'americanFootball' | 'rugby';
export type TemplateId = GrassTemplateId | 'custom';

/** How the turf is mown (visual only): bands perpendicular to `axis`. */
export interface MowPattern {
  axis: 'u' | 'v';
  width: number;
  offset: number;
}

/** Non-painted objects that make the field recognisable (visual only). */
export type Furniture =
  /** Goal centred at p on the goal line, opening into the field along +dir·u. */
  | { kind: 'goal'; p: Vec2; dir: 1 | -1; width: number; height: number; depth: number }
  | { kind: 'tennisNet'; u: number; v0: number; v1: number; height: number }
  /** H posts (rugby) or Y posts (American football) centred at p. */
  | { kind: 'posts'; style: 'rugby' | 'nfl'; p: Vec2; dir: 1 | -1; width: number; crossbar: number; height: number }
  | { kind: 'cornerFlag'; p: Vec2 };

export interface FieldDef {
  template: TemplateId;
  params: Record<string, number>;
  /** Field rectangle [0,length]×[0,width] in the field frame. */
  length: number;
  width: number;
  lineWidth: number;
  primitives: Primitive[];
  mow: MowPattern;
  furniture: Furniture[];
}

export interface ParamIssue {
  param?: string;
  /** i18n key suffix, e.g. 'tooWide'. */
  code: string;
}
