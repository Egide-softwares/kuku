import type { SupabaseClient } from '@supabase/supabase-js';

// A code from an app on the phone, after the password. The server refuses a login without it.

/** Whether this login still has to enter its code. */
export async function needsCode(client: SupabaseClient) {
  const { data, error } = await client.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error) throw error;
  return data.nextLevel === 'aal2' && data.currentLevel !== 'aal2';
}

/** Tries the code on each phone that was added, because people forget which one is which. */
export async function enterCode(client: SupabaseClient, code: string) {
  const { data, error } = await client.auth.mfa.listFactors();
  if (error) throw error;
  let refused: unknown = new Error('No second step');
  for (const factor of data.totp) {
    const answer = await client.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
    if (!answer.error) return;
    refused = answer.error;
  }
  throw refused;
}

export interface Step { id: string; name: string; since: string }
export async function listSteps(client: SupabaseClient): Promise<Step[]> {
  const { data, error } = await client.auth.mfa.listFactors();
  if (error) throw error;
  return data.totp.map((f) => ({ id: f.id, name: f.friendly_name ?? '', since: f.created_at }));
}

/** A new key, shown as a picture to scan. It counts only once a code from it was entered. */
export async function newStep(client: SupabaseClient, name: string) {
  const { data: known } = await client.auth.mfa.listFactors();
  for (const f of known?.all ?? []) if (f.status === 'unverified') await client.auth.mfa.unenroll({ factorId: f.id });
  const { data, error } = await client.auth.mfa.enroll({ factorType: 'totp', friendlyName: name, issuer: 'Kuku' });
  if (error) throw error;
  return { id: data.id, picture: data.totp.qr_code, secret: data.totp.secret };
}
