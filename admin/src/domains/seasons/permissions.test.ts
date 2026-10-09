import { expect, it } from 'vitest';
import { getCapabilitiesForRole } from '../../lib/permissions';
import { seasonOperationCapabilities } from './permissions';
it('allows routine drafts without granting publish, review or destructive powers to the base role', () => { const base = getCapabilitiesForRole('admin'); expect(base).toContain('seasons.view'); expect(base).toContain('seasons.edit_drafts'); for (const capability of Object.values(seasonOperationCapabilities)) expect(base).not.toContain(capability); expect(base).not.toContain('seasons.audit'); expect(base).not.toContain('seasons.configure'); });
it('maps every season operation to an explicit capability in the super-admin role', () => { const privileged = getCapabilitiesForRole('super_admin'); for (const capability of Object.values(seasonOperationCapabilities)) expect(privileged).toContain(capability); expect(privileged).toContain('seasons.review'); expect(privileged).toContain('seasons.audit'); });
