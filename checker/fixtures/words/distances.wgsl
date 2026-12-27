// Turns one printed sheet into distances to the edge of its letters: first along the rows, then across them, for each cell by itself.
struct Sheet { reach: vec4f, cells: array<vec4f> }
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var<storage, read> sheet: Sheet;

struct Place { @builtin(position) at: vec4f, @location(0) @interpolate(flat) cell: vec4f, @location(1) @interpolate(flat) reach: f32 }

// Covers one cell. The distances stop at its borders, so the letters beside it are never looked at.
@vertex fn cell(@builtin(vertex_index) i: u32, @builtin(instance_index) n: u32) -> Place {
  let c = sheet.cells[n];
  let at = mix(c.xy, c.zw, vec2f(f32(i & 1u), f32(i >> 1u))) / vec2f(textureDimensions(source));
  return Place(vec4f(at.x * 2.0 - 1.0, 1.0 - at.y * 2.0, 0.0, 1.0), c, sheet.reach.x);
}

// How much of a pixel is ink, or with `bare` how much is not. Outside the cell there is neither.
fn share(at: vec2i, cell: vec4i, bare: bool) -> f32 {
  if (any(at < cell.xy) || any(at >= cell.zw)) { return 0.0; }
  let ink = textureLoad(source, at, 0).r;
  return select(ink, 1.0 - ink, bare);
}

// How far beyond the middle of this pixel the edge lies. A neighbour that is covered a little pushes it out.
fn past(at: vec2i, cell: vec4i, bare: bool) -> f32 {
  var sides = array<vec2i, 4>(vec2i(-1, 0), vec2i(1, 0), vec2i(0, -1), vec2i(0, 1));
  if (share(at, cell, bare) < 0.5) { return share(at, cell, bare) - 0.5; }
  var more = 0.0;
  for (var i = 0; i < 4; i++) {
    let next = share(at + sides[i], cell, bare);
    if (next < 0.5) { more = max(more, next); }
  }
  return share(at, cell, bare) - 0.5 + more;
}

// Whether an edge lies at this pixel: it is at least half covered, or it is the middle of a stroke so thin that no pixel of it is.
fn marks(at: vec2i, cell: vec4i, bare: bool) -> bool {
  let own = share(at, cell, bare);
  if (own >= 0.5 || own < 0.1) { return own >= 0.5; }
  let beside = max(max(share(at + vec2i(-1, 0), cell, bare), share(at + vec2i(1, 0), cell, bare)), max(share(at + vec2i(0, -1), cell, bare), share(at + vec2i(0, 1), cell, bare)));
  return beside <= own;
}

const NOWHERE = 10000.0;
const NONE = -1.0;
// The nearest pixel of this row with an edge of the ink, or of what is bare: how far it is, and how far the edge lies beyond its middle.
// That is less than 0 only for a thin stroke, whose pixels all count as outside.
fn nearest(at: vec2i, cell: vec4i, reach: i32, bare: bool) -> vec2f {
  for (var i = 0; i <= reach; i++) {
    let left = at - vec2i(i, 0);
    let right = at + vec2i(i, 0);
    var edge = NONE;
    if (marks(left, cell, bare)) { edge = past(left, cell, bare); }
    if (marks(right, cell, bare)) { edge = max(edge, past(right, cell, bare)); }
    if (edge > NONE) { return vec2f(f32(i), edge); }
  }
  return vec2f(NOWHERE, 0.0);
}

@fragment fn along(p: Place) -> @location(0) vec4f {
  let at = vec2i(p.at.xy);
  let cell = vec4i(p.cell);
  let reach = i32(p.reach);
  return vec4f(nearest(at, cell, reach, false), nearest(at, cell, reach, true));
}

// `source` is now what `along` gave.
@fragment fn across(p: Place) -> @location(0) vec4f {
  let at = vec2i(p.at.xy);
  let cell = vec4i(p.cell);
  let reach = i32(p.reach);
  let own = textureLoad(source, at, 0);
  let inside = own.x < 0.5 && own.y >= 0.0;
  var least = p.reach;
  for (var y = max(at.y - reach, cell.y); y <= min(at.y + reach, cell.w - 1); y++) {
    let row = textureLoad(source, vec2i(at.x, y), 0);
    let near = select(row.xy, row.zw, inside);
    least = min(least, length(vec2f(near.x, f32(y - at.y))) - near.y);
  }
  least = max(least, 0.0);
  return vec4f(select(-least, least, inside), 0.0, 0.0, 1.0);
}

// Each smaller copy is the mean of four pixels of the one before.
@vertex fn whole(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}
@fragment fn shrink(@builtin(position) place: vec4f) -> @location(0) vec4f {
  let at = vec2i(place.xy) * 2;
  return (textureLoad(source, at, 0) + textureLoad(source, at + vec2i(1, 0), 0) + textureLoad(source, at + vec2i(0, 1), 0) + textureLoad(source, at + vec2i(1, 1), 0)) * 0.25;
}
