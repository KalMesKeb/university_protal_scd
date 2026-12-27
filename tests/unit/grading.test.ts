import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gpa } from '../../services/academic/src/grading.ts';

test('GPA is weighted by credit hours', () => {
  assert.equal(gpa([{ letter: 'A', credits: 4 }, { letter: 'C', credits: 2 }]), 3.33);
});
test('GPA of nothing is null, not zero', () => assert.equal(gpa([]), null));
test('an F counts its credits', () => assert.equal(gpa([{ letter: 'A', credits: 3 }, { letter: 'F', credits: 3 }]), 2));
