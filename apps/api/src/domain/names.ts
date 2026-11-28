/**
 * The pack's technicians are companies ("Haustechnik Kowalczyk"): where people go by their first
 * name, a company keeps its whole name. The facts loader notes every technician it reads.
 */
const companies = new Set<string>();

export function noteCompany(name: string): void {
  companies.add(name);
}

export const firstName = (name: string): string => (companies.has(name) ? name : name.split(" ")[0]!);
