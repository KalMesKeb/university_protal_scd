import { createApp, defineComponent, h, onMounted, ref } from 'vue';

export const meta = { contractVersion: 1, version: '1.0.0' };
const LETTERS = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D', 'F'];

const table = (head, rows) => h('div', { class: 'ds-table-wrap' }, h('table', { class: 'ds-table' }, [
  h('thead', h('tr', head.map((t) => h('th', t)))), h('tbody', rows),
]));

const Grades = defineComponent({
  props: ['context'],
  setup({ context }) {
    const data = ref(null);
    const term = ref('');
    const course = ref('');
    const registrar = context.user.role === 'registrar';
    const query = () => new URLSearchParams(Object.entries({ term: term.value.trim(), courseCode: course.value.trim().toUpperCase() }).filter(([, v]) => v)).toString();
    const applied = ref('');
    async function load() {
      try { applied.value = query(); data.value = await context.api(`/academic/grades?${applied.value}`); }
      catch (e) { context.announce(e.message, 'error'); }
    }
    async function publish(row, letter) {
      if (!letter) return;
      try {
        await context.api('/academic/grades', { method: 'PUT', body: { studentId: row.studentId, courseCode: row.courseCode, letter } });
        context.announce(`Published ${letter} for ${row.studentName} in ${row.courseCode}.`);
        await load();
      } catch (e) { context.announce(e.message, 'error'); }
    }
    onMounted(load);
    const field = (label, model) => h('label', { class: 'ds-field' }, [label,
      h('input', { class: 'ds-input', value: model.value, onInput: (e) => { model.value = e.target.value; } })]);

    return () => !data.value ? h('p', 'Loading grades…') : [
      h('h1', registrar ? 'Publish grades' : 'My grades'),
      h('form', { class: 'ds-row', onSubmit: (e) => { e.preventDefault(); void load(); } }, [
        field('Term', term), field('Course code', course), h('button', { class: 'ds-button ds-button-quiet' }, 'Apply filters'),
      ]),
      data.value.gpa !== null && h('p', ['GPA: ', h('strong', { class: 'ds-num' }, data.value.gpa.toFixed(2))]),
      data.value.grades.length === 0 ? h('p', 'No courses match. Enrol in a course to see it here.') : table(
        [...(registrar ? ['Student'] : []), 'Code', 'Course', 'Term', 'Grade'],
        data.value.grades.map((row) => h('tr', { key: row.studentId + row.courseCode + row.term }, [
          registrar && h('td', row.studentName), h('td', row.courseCode), h('td', row.courseTitle), h('td', row.term),
          h('td', registrar
            ? h('select', { class: 'ds-input', 'aria-label': `Grade for ${row.studentName}, ${row.courseCode}`, value: row.letter ?? '', onChange: (e) => publish(row, e.target.value) },
              [h('option', { value: '', disabled: true }, 'Not graded'), ...LETTERS.map((l) => h('option', { value: l }, l))])
            : row.letter ?? h('span', { class: 'ds-badge ds-badge-wait' }, 'Pending')),
        ]))),
      h('h2', 'Grade report'),
      h('ds-export', { report: 'grade-report', query: applied.value }),
    ];
  },
});

const Insights = defineComponent({
  props: ['context'],
  setup({ context }) {
    const grades = ref([]);
    const usage = ref([]);
    onMounted(async () => {
      try {
        const [a, b] = await Promise.all([context.api('/academic/grades/distribution'), context.api('/reports/usage/summary')]);
        grades.value = a.distribution;
        usage.value = b.modules;
      } catch (e) { context.announce(e.message, 'error'); }
    });
    return () => {
      const max = Math.max(1, ...grades.value.map((g) => g.count));
      return [
        h('h1', 'Grade distribution'),
        table(['Grade', 'Count', 'Share of the largest group'], grades.value.map((g) => h('tr', [
          h('td', g.letter), h('td', { class: 'ds-num' }, g.count),
          h('td', { style: { width: '60%' } }, g.count ? h('div', { class: 'ds-bar', style: { width: `${(g.count / max) * 100}%` } }) : null),
        ]))),
        h('h2', 'Portal usage'),
        table(['Module', 'Loads', 'Failures', 'Average load (ms)'], usage.value.map((m) => h('tr',
          [m.module, m.loads, m.failures, m.averageMs].map((v) => h('td', { class: 'ds-num' }, v))))),
      ];
    };
  },
});

function define(name, component) {
  if (customElements.get(name)) return;
  customElements.define(name, class extends HTMLElement {
    connectedCallback() {
      if (!this.context) return;
      this.app = createApp(component, { context: this.context });
      this.app.config.compilerOptions.isCustomElement = (tag) => tag.startsWith('ds-');
      this.app.mount(this);
    }
    disconnectedCallback() { this.app?.unmount(); }
  });
}
define('portal-grades', Grades);
define('portal-insights', Insights);
