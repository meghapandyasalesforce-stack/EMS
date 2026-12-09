import { getFullName, transposeChartPositions } from './chartUtils';

export const DESKTOP_NODE_WIDTH = 244;
export const DESKTOP_NODE_HEIGHT = 144;
export const REPORT_BATCH = 6;
export const MIN_DESKTOP_ZOOM = 0.55;
export const READABLE_FIT_ZOOM = 0.85;

/**
 * Choose sibling columns.
 * Classic org mock: siblings stay on ONE horizontal row for normal teams
 * (REPORT_BATCH + one “show more”). Grid-wrap only for huge full-expand fans.
 */
export function chooseSiblingColumns(blockCount, leafOnly, orgSize = 0) {
  if (blockCount <= 1) return 1;

  // One row through a double batch — never stack peers into a fake hierarchy.
  if (blockCount <= REPORT_BATCH * 2) return blockCount;

  // Huge fans (full expand): pack wide; connectors use per-row buses + spine.
  const maxCols = leafOnly
    ? (orgSize > 150 ? 8 : 10)
    : (orgSize > 150 ? 6 : 8);
  return Math.min(maxCols, Math.max(6, Math.ceil(Math.sqrt(blockCount))));
}

/** Index the API's actual reporting links. Never infer managers from departments. */
export function indexHierarchy(employees) {
  const byId = new Map(employees.map(employee => [String(employee.id), employee]));
  const children = new Map([...byId.keys()].map(id => [id, []]));
  const roots = [];
  for (const employee of byId.values()) {
    const parent = employee.reportsTo == null ? null : String(employee.reportsTo);
    if (parent && children.has(parent) && parent !== String(employee.id)) children.get(parent).push(employee);
    else roots.push(employee);
  }
  const reachable = new Set();
  const visit = employee => {
    const id = String(employee.id);
    if (reachable.has(id)) return;
    reachable.add(id);
    for (const child of children.get(id) || []) visit(child);
  };
  roots.forEach(visit);
  for (const employee of byId.values()) {
    if (!reachable.has(String(employee.id))) { roots.push(employee); visit(employee); }
  }
  const descendants = new Map();
  const count = (id, ancestry = new Set()) => {
    if (ancestry.has(id)) return 0;
    if (descendants.has(id)) return descendants.get(id);
    const next = new Set(ancestry).add(id);
    const total = (children.get(id) || []).reduce((sum, child) => {
      const childId = String(child.id);
      return next.has(childId) ? sum : sum + 1 + count(childId, next);
    }, 0);
    descendants.set(id, total);
    return total;
  };
  roots.forEach(employee => count(String(employee.id)));
  return { byId, children, roots, descendants };
}

export function initialDesktopExpansion(index, filtered = false) {
  if (index.byId.size <= 50 || filtered) return new Set(index.children.keys());
  const expanded = new Set();
  for (const root of index.roots) {
    expanded.add(String(root.id));
  }
  return expanded;
}

/** Pack sibling subtrees into bounded rows, reserving gutters for reporting edges. */
export function buildDesktopLayout(index, expanded, limits = new Map(), revealed = new Set(), { horizontal = false } = {}) {
  const positions = new Map();
  const measured = new Map();
  // Measure in tree coordinates, then transpose the positions for a left-to-right chart.
  const nodeWidth = horizontal ? DESKTOP_NODE_HEIGHT : DESKTOP_NODE_WIDTH;
  const nodeHeight = horizontal ? DESKTOP_NODE_WIDTH : DESKTOP_NODE_HEIGHT;
  const orgSize = index.byId.size;
  // Tighter gaps for large orgs so 200+ charts stay navigable; airier for small trees.
  const gap = orgSize > 100 ? 28 : 36;
  const branchGap = orgSize > 100 ? 64 : 80;

  const childrenFor = employee => {
    const id = String(employee.id);
    if (!expanded.has(id)) return [];
    const children = index.children.get(id) || [];
    const limit = limits.get(id) ?? Infinity;
    return children.filter((child, offset) => offset < limit || revealed.has(String(child.id)));
  };

  const measure = (employee, ancestry = new Set()) => {
    const id = String(employee.id);
    if (measured.has(id)) return measured.get(id);
    const next = new Set(ancestry).add(id);
    const children = childrenFor(employee).filter(child => !next.has(String(child.id)));
    const blocks = children.map(child => ({ employee: child, ...measure(child, next) }));
    const leafOnly = blocks.every(block => !block.blocks.length);
    const columns = chooseSiblingColumns(blocks.length, leafOnly, orgSize);
    const columnWidths = Array(columns).fill(nodeWidth);
    const rowHeights = [];
    blocks.forEach((block, i) => {
      columnWidths[i % columns] = Math.max(columnWidths[i % columns], block.width);
      const row = Math.floor(i / columns);
      rowHeights[row] = Math.max(rowHeights[row] || 0, block.height);
    });
    const width = Math.max(nodeWidth, columnWidths.reduce((sum, value) => sum + value, 0) + (columns - 1) * gap);
    const height = nodeHeight + (blocks.length ? branchGap + rowHeights.reduce((sum, value) => sum + value, 0) + (rowHeights.length - 1) * gap : 0);
    const result = { width, height, blocks, columns, columnWidths, rowHeights, gap, branchGap };
    measured.set(id, result);
    return result;
  };

  const place = (employee, left, top, parentRoute = null) => {
    const id = String(employee.id);
    if (positions.has(id)) return;
    const block = measured.get(id);
    const position = {
      x: left + (block.width - nodeWidth) / 2,
      y: top,
      width: nodeWidth,
      height: nodeHeight,
      parentRoute,
    };
    positions.set(id, position);
    block.blocks.forEach((child, i) => {
      const column = i % block.columns;
      const row = Math.floor(i / block.columns);
      const childLeft = left + block.columnWidths.slice(0, column).reduce((sum, value) => sum + value + block.gap, 0);
      const childTop = top + nodeHeight + block.branchGap + block.rowHeights.slice(0, row).reduce((sum, value) => sum + value + block.gap, 0);
      // Lane sits in the gutter left of this child's column — used for wrapped-row routing.
      place(child.employee, childLeft, childTop, {
        parentId: id,
        lane: childLeft - block.gap / 2,
        row,
      });
    });
  };

  let left = gap;
  let height = 0;
  for (const root of index.roots) {
    const block = measure(root);
    place(root, left, gap);
    left += block.width + gap;
    height = Math.max(height, block.height + gap * 2);
  }
  const width = Math.max(left, nodeWidth + gap * 2);
  height = Math.max(height, nodeHeight + gap * 2);
  return horizontal
    ? { positions: transposeChartPositions(positions), dimensions: { width: height, height: width } }
    : { positions, dimensions: { width, height } };
}

export function hiddenDescendantCounts(index, positions) {
  const visibleCounts = new Map();
  const count = (id, seen = new Set()) => {
    if (seen.has(id)) return 0;
    if (visibleCounts.has(id)) return visibleCounts.get(id);
    const next = new Set(seen).add(id);
    const total = (index.children.get(id) || []).reduce((sum, child) => {
      const childId = String(child.id);
      return next.has(childId) ? sum : sum + (positions.has(childId) ? 1 : 0) + count(childId, next);
    }, 0);
    visibleCounts.set(id, total);
    return total;
  };
  index.roots.forEach(root => count(String(root.id)));
  return new Map([...index.byId.keys()].map(id => [id, Math.max(0, (index.descendants.get(id) || 0) - (visibleCounts.get(id) || 0))]));
}

export function employeeSearchText(employee) {
  return [getFullName(employee), employee.employeeId, employee.jobTitle, employee.department, employee.position].join(' ').toLowerCase();
}

/** Bound raster dimensions/pixel count without dropping employees from full exports. */
export function safeExportScale(dimensions, desired = 2) {
  const width = dimensions.width + 96;
  const height = dimensions.height + 132;
  return Math.min(desired, 8192 / width, 8192 / height, Math.sqrt(32_000_000 / (width * height)));
}
