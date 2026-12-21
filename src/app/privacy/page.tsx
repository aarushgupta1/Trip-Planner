import Link from 'next/link';
import BrandMark from '@/components/BrandMark';

export const metadata = { title: 'Privacy Policy · Trip Planner' };

const UPDATED = 'December 21, 2026';

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-8">
      <h2 className="text-base font-bold text-gray-900 dark:text-gray-100">{title}</h2>
      <div className="mt-2 space-y-3 text-sm leading-relaxed text-gray-600 dark:text-gray-300">{children}</div>
    </section>
  );
}

function List({ items }: { items: React.ReactNode[] }) {
  return (
    <ul className="list-disc pl-5 space-y-1.5">
      {items.map((item, i) => <li key={i}>{item}</li>)}
    </ul>
  );
}

export default function PrivacyPage() {
  return (
    <main className="min-h-dvh bg-gray-50 dark:bg-gray-950 px-4 py-10">
      <div className="mx-auto w-full max-w-2xl">
        <Link href="/" className="inline-flex items-center gap-2">
          <BrandMark size={24} />
          <span className="font-semibold text-lg tracking-tight text-gray-900 dark:text-gray-100">Trip Planner</span>
        </Link>

        <div className="mt-6 bg-white dark:bg-gray-900 rounded-2xl shadow-sm border border-gray-200 dark:border-gray-800 p-6 sm:p-8">
          <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">Privacy Policy</h1>
          <p className="mt-1 text-xs text-gray-400 dark:text-gray-500">Last updated {UPDATED}</p>

          <p className="mt-5 text-sm leading-relaxed text-gray-600 dark:text-gray-300">
            Trip Planner helps you and the people you travel with plan trips together. This policy explains what we collect,
            why, who it is shared with, and the choices you have. We do not sell your data or show ads.
          </p>

          <Section title="What we collect">
            <List
              items={[
                <><strong>Account details:</strong> your email address, your name, and your password (stored only as a secure hash by our authentication provider).</>,
                <><strong>Trip content you add:</strong> trips, dates, cities, events, lodging, the shared Travelpad and other notes, travel details, tickets and documents (attached to an event or to the whole trip), packing items, and the people you invite to a trip.</>,
                <><strong>Photos:</strong> pictures you upload to a trip’s Photos album, along with the date and time they were taken. We do not read or store the GPS location embedded in a photo.</>,
                <><strong>Conversations with Aero:</strong> the messages you send to the Aero assistant, and its replies.</>,
                <><strong>Voice:</strong> if you use voice mode, your browser converts your speech to text on your device or through your browser’s speech service. We receive only the resulting text.</>,
                <><strong>Notification settings:</strong> if you turn on reminders, a push subscription for your device and your chosen reminder time.</>,
                <><strong>Basic technical data:</strong> standard server logs such as IP address, browser type and request times, used to keep the service running and secure.</>,
              ]}
            />
            <p>We do not use advertising or analytics trackers. We use only the cookies and local storage needed to keep you signed in and to remember your settings (such as your °F/°C choice) and offline data on your device.</p>
          </Section>

          <Section title="How we use it">
            <List
              items={[
                'To run the app: show your trips, sync them across your devices and with your travel companions, and let you work offline.',
                'To power features you use, such as weather, maps, travel times, place lookups, Aero suggestions and edits, and event reminders.',
                'To keep the service secure, prevent abuse and fix problems.',
              ]}
            />
          </Section>

          <Section title="Who can see your content">
            <p>
              Everyone you add to a trip can see and edit that trip’s content, including events, lodging, photos and your name.
              The Travelpad, tickets and documents are visible to trip members. Uploaded tickets and documents are stored at web addresses that are hard to guess but not password-protected, so only share a link to one if you are comfortable with anyone holding it being able to open it. Anyone you give a shared album link to can view that album
              without signing in, until you turn the link off.
            </p>
          </Section>

          <Section title="Services we rely on">
            <p>We share only what each service needs to do its job:</p>
            <List
              items={[
                <><strong>Supabase:</strong> hosts our database, file storage and sign-in. Your account and trip data are stored there.</>,
                <><strong>Vercel:</strong> hosts the website and runs our servers.</>,
                <><strong>Anthropic:</strong> when you ask Aero something, your message and the relevant details of your trip (such as dates, cities, events and weather) are sent to Anthropic’s Claude API to generate a reply. Under Anthropic’s commercial terms, data sent through the API is not used to train its models by default.</>,
                <><strong>ElevenLabs:</strong> when Aero speaks aloud, the text of its reply is sent to ElevenLabs to produce the audio. If that is unavailable, your browser’s built-in voice is used instead.</>,
                <><strong>Open-Meteo:</strong> weather and place-name search. Requests include city names or coordinates, not your identity.</>,
                <><strong>OpenStreetMap services (Nominatim, OSRM, map tiles):</strong> address lookup, travel times and maps. Requests include place names or coordinates, and your IP address as part of normal web traffic.</>,
                <><strong>Google Places:</strong> looking up details about places and attractions. Requests include the place name and area.</>,
                <><strong>Your browser’s push service (Apple, Google or Mozilla):</strong> delivers reminder notifications.</>,
              ]}
            />
            <p>These providers handle data under their own privacy policies. We do not otherwise share your data, except where required by law.</p>
          </Section>

          <Section title="Storage and retention">
            <p>
              We keep your data while your account is active. Deleting a trip removes its content. Photos you delete are removed
              from storage. Some data may remain in routine backups for a short period before it is overwritten.
              Trip data is also cached on your devices so the app works offline; signing out or clearing your browser data removes that copy.
            </p>
          </Section>

          <Section title="Your choices">
            <List
              items={[
                'View and edit your trips and profile at any time in the app.',
                'Delete trips, events, photos or tickets whenever you like.',
                'Turn reminders off from the bell menu, or block notifications in your browser.',
                'Deny microphone or location access in your browser settings. Features that need them will simply stay off.',
                'Ask us to export or delete your account and all associated data by contacting us below.',
              ]}
            />
          </Section>

          <Section title="Security">
            <p>
              Data is encrypted in transit, and access to each trip is limited to its members through database access rules.
              No system is perfectly secure, so please use a strong, unique password.
            </p>
          </Section>

          <Section title="Children">
            <p>Trip Planner is not intended for children under 13, and we do not knowingly collect their information. If you believe a child has given us data, contact us and we will delete it.</p>
          </Section>

          <Section title="Changes to this policy">
            <p>If we make meaningful changes, we will update the date above and, where appropriate, tell you in the app.</p>
          </Section>

          <Section title="Contact">
            <p>
              Questions or requests about your data? Contact the app’s operator at{' '}
              <a href="mailto:sudeep@mathisys.com" className="text-blue-600 dark:text-blue-400 hover:underline">sudeep@mathisys.com</a>.
            </p>
          </Section>
        </div>
      </div>
    </main>
  );
}
