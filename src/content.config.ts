import { defineCollection } from 'astro:content';
import { file } from 'astro/loaders';
import { z } from 'astro/zod';

const text = z.string().trim().min(1);
const webLink = z.url({ protocol: /^https?$/ });

// Each object in a JSON array needs a unique string id for Astro's file loader.
const events = defineCollection({
  loader: file('src/data/events.json'),
  schema: z.object({
    title: text,
    date: z.iso.date().optional(),
    description: text,
    location: text.optional(),
    url: webLink.optional(),
  }),
});

const projects = defineCollection({
  loader: file('src/data/projects.json'),
  schema: z.object({
    title: text,
    description: text,
    tags: z.array(text).default([]),
    url: webLink.optional(),
  }),
});

const team = defineCollection({
  loader: file('src/data/team.json'),
  schema: ({ image }) => z.object({
    name: text,
    role: text,
    bio: text.optional(),
    // Local image path relative to team.json, e.g. "./photos/member.jpg".
    photo: image().optional(),
    url: webLink.optional(),
  }),
});

export const collections = { events, projects, team };
