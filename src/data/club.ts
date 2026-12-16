export interface CommunityContact {
  label: string;
  href: `https://${string}` | `mailto:${string}`;
}

// Add the official signup form, community channels or club inbox here.
// The Join page displays these links in the order listed.
export const communityContacts: CommunityContact[] = [];
