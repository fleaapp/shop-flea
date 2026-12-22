import * as React from 'npm:react@18.3.1';
import { Body, Container, Head, Heading, Html, Preview, Text, Section, Button } from 'npm:@react-email/components@0.0.22';
import { main, container, card, h1, text, button } from './styles.ts';
import type { TemplateEntry } from './types.ts';

const Email = ({ username = 'A new user', profilePath = '/admin/users' }: { username?: string; profilePath?: string }) => (
  <Html lang="en" dir="ltr"><Head /><Preview>A new account has joined Flea.</Preview>
    <Body style={main}><Container style={container}><Section style={card}>
      <Heading style={h1}>New Flea account.</Heading>
      <Text style={text}>{username} has created an account.</Text>
      <Button style={button} href={`https://app.finditonflea.com${profilePath}`}>View profile</Button>
    </Section></Container></Body>
  </Html>
);
export const template = { component: Email, subject: 'New Flea account.', displayName: 'Admin signup alert', previewData: { username: '@alex' } } satisfies TemplateEntry;
