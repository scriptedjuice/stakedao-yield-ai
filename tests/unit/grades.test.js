import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gradeRank, worstGrade, isAtLeast, compareGrades } from '../../src/domain/grades.js';

test('scale A+ > A > … > F > NR', () => {
  assert.ok(gradeRank('A+') < gradeRank('A'));
  assert.ok(gradeRank('C-') < gradeRank('D'));
  assert.ok(gradeRank('F') < gradeRank('NR'));
  assert.equal(gradeRank('Z'), gradeRank('NR'));
  assert.equal(compareGrades('B', 'C+'), -1);
  assert.equal(compareGrades('C+', 'C+'), 0);
});

test('worst grade, partial evidence marked with *', () => {
  assert.equal(worstGrade(['A+', 'C+', 'B']), 'C+');
  assert.equal(worstGrade(['A', 'B-*']), 'B-*');
  assert.equal(worstGrade(['A', 'NR']), 'NR');
  assert.equal(worstGrade([]), 'NR');
});

test('isAtLeast respects C+ minimum and treats NR as failing', () => {
  assert.ok(isAtLeast('B-', 'C+'));
  assert.ok(isAtLeast('C+', 'C+'));
  assert.ok(isAtLeast('C+*', 'C+'));
  assert.ok(!isAtLeast('C', 'C+'));
  assert.ok(!isAtLeast('NR', 'C+'));
});
