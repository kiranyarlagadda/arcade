/**
 * Fold Ferry chart book. The eight authored crossings are transcribed from
 * the ticket desk table into frozen stage records. Labels are parsed exactly
 * once at module load and no run state lives here.
 */

/**
 * A frozen one-based chart cell: [x, y] with columns A–F as x=1…6 eastward
 * and rows 1–6 as y=1…6 southward.
 * @typedef {[number, number]} Cell
 */

/**
 * @typedef {Object} Stage
 * @property {number} id
 * @property {string} title
 * @property {Cell} start
 * @property {Cell} dock
 * @property {string[]} creases
 * @property {Cell[]} offices
 * @property {Cell[]} reefs
 * @property {number} par
 */

/**
 * One authored chart row as printed. Dash columns are written as null and
 * become empty arrays when the row is compiled.
 * @typedef {Object} ChartRow
 * @property {number} id
 * @property {string} title
 * @property {string} start
 * @property {string} dock
 * @property {string[]} creases
 * @property {string[]|null} offices
 * @property {string[]|null} reefs
 * @property {number} par
 */

/**
 * Parse one printed chart label such as "F5" into a frozen one-based cell.
 * Accepts exactly A–F followed by 1–6 and nothing else.
 * @param {string} label
 * @returns {Cell}
 */
function parseCell(label) {
  if (typeof label !== 'string' || !/^[A-F][1-6]$/.test(label)) {
    throw new TypeError(`fold chart label "${label}" is not A-F followed by 1-6`);
  }
  return Object.freeze([label.charCodeAt(0) - 64, label.charCodeAt(1) - 48]);
}

/**
 * Compile one authored chart row into a frozen stage record. Every label is
 * converted exactly once here and the record, its lists and every pair are
 * frozen individually.
 * @param {ChartRow} row
 * @returns {Stage}
 */
function compile(row) {
  return Object.freeze({
    id: row.id,
    title: row.title,
    start: parseCell(row.start),
    dock: parseCell(row.dock),
    creases: Object.freeze(row.creases.slice()),
    offices: Object.freeze((row.offices ?? []).map(parseCell)),
    reefs: Object.freeze((row.reefs ?? []).map(parseCell)),
    par: row.par,
  });
}

const CHART_ROWS = [
  {
    id: 1,
    title: 'First Press',
    start: 'A3',
    dock: 'F3',
    creases: ['V3'],
    offices: null,
    reefs: null,
    par: 1,
  },
  {
    id: 2,
    title: 'Elbow',
    start: 'B2',
    dock: 'E5',
    creases: ['V3', 'H3'],
    offices: ['E2'],
    reefs: null,
    par: 2,
  },
  {
    id: 3,
    title: 'Return Mail',
    start: 'A1',
    dock: 'D6',
    creases: ['V2', 'V3', 'H3'],
    offices: ['F1'],
    reefs: ['D1'],
    par: 4,
  },
  {
    id: 4,
    title: 'Narrows',
    start: 'F5',
    dock: 'A2',
    creases: ['V2', 'V3', 'V4', 'H2', 'H3'],
    offices: ['C5', 'B2'],
    reefs: ['A5', 'F2'],
    par: 6,
  },
  {
    id: 5,
    title: 'Crosswind',
    start: 'B6',
    dock: 'E1',
    creases: ['V2', 'V3', 'V4', 'H2', 'H3', 'H4'],
    offices: ['C6', 'F3'],
    reefs: ['E6', 'C1', 'F4'],
    par: 8,
  },
  {
    id: 6,
    title: 'Night Post',
    start: 'A4',
    dock: 'F1',
    creases: ['V1', 'V3', 'V4', 'H2', 'H3', 'H4'],
    offices: ['B1', 'E6'],
    reefs: ['F4', 'E1', 'B6'],
    par: 10,
  },
  {
    id: 7,
    title: 'False Port',
    start: 'D2',
    dock: 'A5',
    creases: ['V2', 'V3', 'V5', 'H1', 'H3', 'H4'],
    offices: ['A2', 'F5', 'C4'],
    reefs: ['D5', 'F2', 'C5'],
    par: 10,
  },
  {
    id: 8,
    title: 'Last Collection',
    start: 'A1',
    dock: 'F6',
    creases: ['V1', 'V2', 'V3', 'V4', 'H2', 'H3', 'H5'],
    offices: ['D1', 'C6', 'F3'],
    reefs: ['A6', 'D6', 'C1', 'F1'],
    par: 12,
  },
];

/**
 * The eight compiled charts in printed order, frozen as a whole.
 * @type {Stage[]}
 */
export const levels = Object.freeze(CHART_ROWS.map(compile));

/**
 * Look up one compiled chart by its printed one-based id.
 * @param {number} id
 * @returns {Stage}
 */
export function level(id) {
  if (!Number.isInteger(id) || id < 1 || id > levels.length) {
    throw new RangeError(`fold stage id ${id} is outside 1-${levels.length}`);
  }
  return levels[id - 1];
}