// Framework-neutral elements. They render in light DOM so that styles.css applies to them.
class Alert extends HTMLElement {
  connectedCallback() { this.setAttribute('role', this.getAttribute('tone') === 'error' ? 'alert' : 'status'); }
}

/** <ds-export report="grade-report" query="term=x"> : download links for the report component. */
class Export extends HTMLElement {
  static observedAttributes = ['report', 'query'];
  connectedCallback() { this.render(); }
  attributeChangedCallback() { this.render(); }
  render() {
    const report = this.getAttribute('report');
    if (!report) return;
    this.replaceChildren(...[['pdf', 'Download PDF'], ['xlsx', 'Download Excel']].map(([format, label]) => {
      const params = new URLSearchParams(this.getAttribute('query') ?? '');
      params.set('format', format);
      const link = document.createElement('a');
      link.className = 'ds-button ds-button-quiet';
      link.href = `/api/reports/reports/${encodeURIComponent(report)}?${params}`;
      link.setAttribute('download', '');
      link.textContent = label;
      return link;
    }));
  }
}
if (!customElements.get('ds-alert')) customElements.define('ds-alert', Alert);
if (!customElements.get('ds-export')) customElements.define('ds-export', Export);
