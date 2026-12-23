export const PROJECT = 'demo-jayek-commission-cards';
export function assertPilot(env) {
  if (env.COMMISSION_CARDS_PILOT !== 'true' || env.GCLOUD_PROJECT !== PROJECT ||
      !/^127\.0\.0\.1:\d{2,5}$/.test(env.FIRESTORE_EMULATOR_HOST || '') ||
      !/^127\.0\.0\.1:\d{2,5}$/.test(env.FIREBASE_AUTH_EMULATOR_HOST || '')) {
    throw Error('Commission cards disabled: local Auth and Firestore emulators required.');
  }
}
