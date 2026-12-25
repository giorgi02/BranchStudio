import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatDate } from '../shared/date';
import { GraphBuilder } from '../shared/graph';

const commits = (text: string) => text.trim().split('\n').map(line => {
  const [hash, ...parents] = line.trim().split(' ');
  return { hash, parents };
});
const build = (text: string) => {
  const graph = new GraphBuilder();
  graph.add(commits(text));
  return graph.rows;
};
const lines = (segments: { from: number; to: number }[]) => segments.map(s => `${s.from}-${s.to}`).sort().join(' ');

test('a straight history uses one lane', () => {
  const rows = build('c b\nb a\na');
  assert.deepEqual(rows.map(r => r.lane), [0, 0, 0]);
  assert.deepEqual(rows.map(r => lines(r.top)), ['', '0-0', '0-0']);
  assert.equal(lines(rows[2].bottom), '');
});

test('a merged branch leaves and rejoins the first lane', () => {
  const rows = build('m b f\nf a\nb a\na');
  assert.deepEqual(rows.map(r => r.lane), [0, 1, 0, 0]);
  assert.equal(lines(rows[0].bottom), '0-0 0-1');
  assert.equal(lines(rows[1].bottom), '0-0 1-1');
  assert.equal(lines(rows[3].top), '0-0 1-0');
  assert.notEqual(rows[0].color, rows[1].color);
  assert.equal(rows[2].color, rows[0].color);
});

test('a merge joins a lane that already waits for its second parent', () => {
  const rows = build('t x\nm b x\nx b\nb');
  assert.deepEqual(rows.map(r => r.lane), [0, 1, 0, 0]);
  assert.equal(lines(rows[1].bottom), '0-0 1-0 1-1');
  assert.equal(lines(rows[3].top), '0-0 1-0');
});

test('free lanes are reused and every row links to the next', () => {
  const rows = build('m1 m2 x\nx m2\nm2 b y\ny b\nb');
  assert.equal(Math.max(...rows.map(r => r.lane)), 1);
  for (let i = 1; i < rows.length; i++) assert.equal(rows[i - 1].bottom, rows[i].top);
});

test('adding in batches gives the same graph', () => {
  const all = commits('m b f\nf a\nb a\na z\nz');
  const whole = new GraphBuilder();
  whole.add(all);
  const parts = new GraphBuilder();
  parts.add(all.slice(0, 2));
  assert.equal(lines(parts.rows[1].bottom), '0-0 1-1');
  parts.add(all.slice(2));
  assert.deepEqual(parts.rows, whole.rows);
});

test('formatDate', () => {
  const at = (h: number) => new Date(2026, 11, 5, h, 3, 9).getTime() / 1000;
  assert.equal(formatDate(at(13), 'dd/MM/yyyy h:mm:ss tt'), '05/12/2026 1:03:09 PM');
  assert.equal(formatDate(at(0), 'yyyy-MM-dd HH:mm hh tt'), '2026-12-05 00:03 12 AM');
});
