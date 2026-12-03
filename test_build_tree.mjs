import assert from 'node:assert/strict';
import test from 'node:test';
import {observedTree, stages} from './web/build-tree.js';

function outline(node) {
  return node && [node.stage.id, outline(node.left), outline(node.right)];
}

test('the five-stage map keeps its branches when tool events arrive in a different order', () => {
  const shape = ['discover', ['plan', null, null],
    ['compile', ['read', null, null], ['verify', null, null]]];
  for (const sequence of [
    ['plan', 'discover', 'read', 'compile', 'verify'],
    ['discover', 'verify', 'compile', 'plan', 'read'],
    ['verify', 'read', 'plan', 'compile', 'discover'],
  ]) assert.deepEqual(outline(observedTree(new Set(sequence))), shape);
});

test('each partial trace contains exactly the recorded stages', () => {
  for (let mask = 0; mask < 2 ** stages.length; mask++) {
    const recorded = stages.filter((_, i) => mask & (1 << i)).map(stage => stage.id);
    const tree = outline(observedTree(new Set(recorded)));
    assert.deepEqual((tree || []).flat(Infinity).filter(Boolean).sort(), recorded.sort());
  }
});

test('export and delivery follow validation once those events are recorded', () => {
  const tree = observedTree(new Set(stages.map(stage => stage.id)));
  assert.equal(tree.right.right.stage.id, 'verify');
  assert.equal(tree.right.right.right.stage.id, 'export');
  assert.equal(tree.right.right.right.right.stage.id, 'payment');
});
