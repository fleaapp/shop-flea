import * as React from 'npm:react@18.3.1';
import { Body, Container, Head, Heading, Html, Preview, Text, Section, Button } from 'npm:@react-email/components@0.0.22';
import { main, container, card, h1, text, button } from './styles.ts';
import type { TemplateEntry } from './types.ts';

const Email = () => (
  <Html lang="en" dir="ltr"><Head /><Preview>Upload your ID in Flea to complete verification and receive payouts.</Preview>
    <Body style={main}><Container style={container}><Section style={card}>
      <Heading style={h1}>Upload your ID to receive payouts.</Heading>
      <Text style={text}>Your payment provider needs an identity document to complete your verification. Your payouts are paused until verification is approved.</Text>
      <Text style={text}>Open your seller dashboard in Flea and upload a clear photo of your ID. Check that the name and date of birth you entered match your ID.</Text>
      <Text style={text}>Upload your ID securely inside Flea - do not reply to this email with your document.</Text>
      <Button style={button} href="https://app.finditonflea.com/seller-dashboard">Complete ID verification</Button>
    </Section></Container></Body>
  </Html>
);
export const template = { component: Email, subject: 'Upload your ID to receive payouts on Flea.', displayName: 'Seller ID verification', previewData: {} } satisfies TemplateEntry;