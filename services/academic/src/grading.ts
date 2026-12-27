// Letter grade to grade point. A common Ethiopian university scale; adjust to your institution.
export const GRADE_POINTS = {
  'A+': 4, A: 4, 'A-': 3.75, 'B+': 3.5, B: 3, 'B-': 2.75, 'C+': 2.5, C: 2, 'C-': 1.75, D: 1, F: 0,
} as const;
export type Letter = keyof typeof GRADE_POINTS;
export const LETTERS = Object.keys(GRADE_POINTS) as Letter[];

export function gpa(grades: { letter: Letter; credits: number }[]): number | null {
  const credits = grades.reduce((sum, g) => sum + g.credits, 0);
  if (!credits) return null;
  const points = grades.reduce((sum, g) => sum + GRADE_POINTS[g.letter] * g.credits, 0);
  return Math.round((points / credits) * 100) / 100;
}
