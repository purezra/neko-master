import type { DiagnosticConnection, DiagnosticServiceId } from '@neko-master/shared';
import { DIAGNOSTIC_SERVICES as SERVICES } from '@neko-master/shared';

const isDomain = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);
const SERVICE_DEFINITIONS = Object.entries(SERVICES);

export function matchesDiagnosticService(connection: DiagnosticConnection, service: DiagnosticServiceId): boolean {
  const definition = SERVICES[service];
  const host = connection.host.toLowerCase().replace(/\.$/, '');
  if (definition.exclude?.some(domain => isDomain(host, domain))) return false;
  if (definition.domains.some(domain => isDomain(host, domain))) return true;
  // Specific known service hosts take precedence over incidental shared outer policy names.
  if (host && service !== 'downloads' && SERVICE_DEFINITIONS.some(([id, value]) => id !== 'downloads' && id !== service &&
    !value.exclude?.some(domain => isDomain(host, domain)) && value.domains.some(domain => isDomain(host, domain)))) return false;
  return [connection.rulePayload, ...connection.chains].some(value => definition.names.test(value));
}
