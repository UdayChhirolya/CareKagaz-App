import { CONTACT_EMAIL, LegalPage } from '@/components/LegalPage';

export default function Terms() {
  return (
    <LegalPage
      title="Terms of use"
      sections={[
        {
          heading: 'Using CareKagaz',
          body: [
            'CareKagaz is a free tool to store and organise your family’s documents. By signing in you agree to these terms.',
            'Upload only documents that belong to you or to family members who are happy for you to keep them.',
          ],
        },
        {
          heading: 'AI-read details',
          body: [
            'Details are read from your documents by AI and can be wrong. Check them before relying on them, especially dates, amounts and test results.',
            'CareKagaz does not give medical, legal or financial advice.',
          ],
        },
        {
          heading: 'Keep your originals',
          body: [
            'CareKagaz is a convenience copy. Keep original documents safe; we cannot guarantee the service will always be available or that data can never be lost.',
          ],
        },
        {
          heading: 'Changes',
          body: ['We may update CareKagaz and these terms. The date at the top shows the latest version.'],
        },
        {
          heading: 'Contact',
          body: [`Questions: ${CONTACT_EMAIL}`],
        },
      ]}
    />
  );
}
