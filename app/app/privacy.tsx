import { CONTACT_EMAIL, LegalPage } from '@/components/LegalPage';

export default function Privacy() {
  return (
    <LegalPage
      title="Privacy policy"
      sections={[
        {
          heading: 'What CareKagaz does',
          body: [
            'CareKagaz helps a family keep its documents (bills, warranties, insurance, IDs, vehicle documents, prescriptions and lab reports) in one place, reads the important details from them, and reminds you before anything expires.',
          ],
        },
        {
          heading: 'What we collect',
          body: [
            'Your Google account name, email address and profile picture, used only to sign you in.',
            'The names and relations of family members you add.',
            'The photos and PDFs you upload, and the details read from them (for example dates, amounts, medicines and test results).',
          ],
        },
        {
          heading: 'How we use it',
          body: [
            'Only to run CareKagaz for you: to file your documents, show them back to you and remind you about dates.',
            'To read a document, its image is sent to Google’s Gemini AI service, which returns the details. Aadhaar and PAN numbers are masked when they are read.',
            'We do not sell your data, show ads, or share your documents with anyone else. Each account sees only its own family’s documents, and those of people who chose to share theirs with it.',
          ],
        },
        {
          heading: 'Google user data',
          body: [
            'When you sign in with Google we receive only your name, email address and profile picture. We do not request access to your Gmail, Drive, contacts or any other Google data.',
            'CareKagaz’s use of information received from Google APIs adheres to the Google API Services User Data Policy, including the Limited Use requirements.',
          ],
        },
        {
          heading: 'Where it is stored',
          body: [
            'Your documents and details are stored with Supabase (database and private file storage). Our server runs on Render. Access is limited to your signed-in account.',
          ],
        },
        {
          heading: 'How it is protected',
          body: [
            'Encrypted in storage: every document file, its full text and summary, your questions and answers, and your profile photo are encrypted with AES-256 before they are stored. Each family has its own key, and the master key is kept only on our server, never next to your data. A copy of the database or file storage on its own shows only scrambled data.',
            'Encrypted on the way: everything between the app and our server travels over HTTPS.',
            'On your phone: your sign-in is kept in the phone’s secure keychain, the app is left out of phone backups, and signing out removes every document kept on the phone.',
            'What this is not: it is not end-to-end encryption. Our server has to open a document to read it with AI, answer your questions, make share links and send reminder emails. Titles, dates and categories stay readable to the server so lists and reminders work.',
          ],
        },
        {
          heading: 'Deleting your data',
          body: [
            'You can delete any document, or remove a family member together with their documents, from inside the app at any time.',
            `To delete your whole account and everything in it, open Profile › Delete my account. It is removed at once. You can also email ${CONTACT_EMAIL} from the address you sign in with.`,
          ],
        },
        {
          heading: 'Health information',
          body: [
            'CareKagaz is not a medical service and does not give medical advice. Results are only compared with the range printed on your report. Always discuss results with your doctor.',
          ],
        },
        {
          heading: 'Contact',
          body: [`Questions about privacy: ${CONTACT_EMAIL}`],
        },
      ]}
    />
  );
}
