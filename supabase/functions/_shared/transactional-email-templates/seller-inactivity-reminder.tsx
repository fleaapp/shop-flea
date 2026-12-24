import * as React from 'npm:react@18.3.1';
import { Body, Button, Container, Head, Heading, Html, Preview, Section, Text } from 'npm:@react-email/components@0.0.22';
import { main, container, card, h1, text, button } from './styles.ts';
import type { TemplateEntry } from './registry.ts';

const Email = ({ message = 'Your listings are due to become inactive after 30 days away. Open Flea before the deadline to keep them available for buyers.' }: { message?: string }) => (
  <Html lang="en" dir="ltr">
    <Head />
    <Preview>Your Flea listings are approaching their inactivity deadline.</Preview>
    <Body style={main}><Container style={container}><Section style={card}>
      <Heading style={h1}>🕰️ Keep your listings available.</Heading>
      <Text style={text}>{message}</Text>
      <Text style={text}>Once your account is inactive, buyers cannot purchase your listings. Open Flea while signed in to keep selling.</Text>
      <Button style={button} href="https://app.finditonflea.com/profile">Open Flea</Button>
    </Section></Container></Body>
  </Html>
);
export const template = { component: Email, subject: 'Your Flea listings will become inactive soon.', displayName: 'Seller: Inactivity deadline', previewData: { message: '🕰️ Your listings will become inactive in two days, after 30 days away. Open Flea before then to keep them available for buyers.' } } satisfies TemplateEntry;
