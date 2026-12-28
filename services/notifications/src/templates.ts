export type Templates = Record<string, (data: any) => { title: string; body: string }>;
const money = (d: any) => `${d.currency} ${(d.amountMinor / 100).toFixed(2)}`;

/** The only domain knowledge in this component. Another project supplies its own map. */
export const portalTemplates: Templates = {
	'payment.succeeded': (d) => ({ title: 'Payment received', body: `We received ${money(d)} for ${d.courseCode}. Reference: ${d.txRef}.` }),
	'payment.failed': (d) => ({ title: 'Payment not completed', body: `Your payment of ${money(d)} for ${d.courseCode} did not go through. You can try again.` }),
	'grade.published': (d) => ({ title: 'Grade published', body: `Your grade for ${d.courseCode} (${d.term}) is now available in the portal.` }),
	'course.enrolled': (d) => ({ title: 'Enrolment confirmed', body: `You are enrolled in ${d.courseCode} ${d.courseTitle}. The course fee is listed under Payments.` }),
};
