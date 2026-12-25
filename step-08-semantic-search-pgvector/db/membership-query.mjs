const valid = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
export function membershipQuery(orgId, userId) {
  if (!valid(orgId) || !valid(userId)) throw new Error('Invalid company or user ID');
  return `SELECT m.role FROM member m JOIN organization o ON o.id=m."organizationId" JOIN "user" u ON u.id=m."userId" WHERE o.id='${orgId}' AND u.id='${userId}'`;
}
