// Minimale Typen für die Teile von clipper-lib, die wir benutzen.
declare module "clipper-lib" {
  export interface IntPoint {
    X: number;
    Y: number;
  }
  export type Path = IntPoint[];
  export type Paths = Path[];
  export const JoinType: { jtSquare: number; jtRound: number; jtMiter: number };
  export const EndType: { etClosedPolygon: number; etClosedLine: number; etOpenButt: number };
  export class ClipperOffset {
    constructor(miterLimit?: number, arcTolerance?: number);
    AddPath(path: Path, joinType: number, endType: number): void;
    Execute(solution: Paths, delta: number): void;
  }
  export const PolyType: { ptSubject: number; ptClip: number };
  export const ClipType: { ctUnion: number };
  export const PolyFillType: { pftNonZero: number };
  export class Clipper {
    static Area(path: Path): number;
    AddPath(path: Path, polyType: number, closed: boolean): boolean;
    Execute(clipType: number, solution: Paths, subjectFill: number, clipFill: number): boolean;
  }
  const ClipperLib: {
    JoinType: typeof JoinType;
    EndType: typeof EndType;
    ClipperOffset: typeof ClipperOffset;
    PolyType: typeof PolyType;
    ClipType: typeof ClipType;
    PolyFillType: typeof PolyFillType;
    Clipper: typeof Clipper;
  };
  export default ClipperLib;
}
