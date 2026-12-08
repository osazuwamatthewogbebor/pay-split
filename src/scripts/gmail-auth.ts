import 'dotenv/config';
import http from 'node:http';
import { OAuth2Client } from 'google-auth-library';

/**
 * One-time interactive helper to mint GMAIL_REFRESH_TOKEN for GmailApiEmailAdapter.
 * Usage: set GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET in .env, then run `npm run gmail:auth`.
 */
function main() {
  const clientId = process.env['GMAIL_CLIENT_ID'];
  const clientSecret = process.env['GMAIL_CLIENT_SECRET'];
  if (!clientId || !clientSecret) {
    console.error('Set GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET in .env first.');
    process.exit(1);
  }

  const redirectUri = 'http://localhost:53682/oauth2callback';
  const client = new OAuth2Client(clientId, clientSecret, redirectUri);
  const authUrl = client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: ['https://www.googleapis.com/auth/gmail.send'],
  });

  console.log('\nOpen this URL in your browser and authorize your PaySplit sender Gmail account:\n');
  console.log(authUrl, '\n');

  const server = http.createServer((req, res) => {
    void (async () => {
      if (!req.url?.startsWith('/oauth2callback')) return;
      const url = new URL(req.url, redirectUri);
      const code = url.searchParams.get('code');
      if (!code) {
        res.statusCode = 400;
        res.end('Missing authorization code');
        return;
      }

      const { tokens } = await client.getToken(code);
      res.setHeader('Content-Type', 'text/plain');
      res.end('Authorization complete! You may close this tab and check your terminal.');
      console.log('GMAIL_REFRESH_TOKEN=' + (tokens.refresh_token ?? '<none returned>'));
      server.close();
    })();
  });

  server.listen(53682, () => {
    console.log('Waiting for OAuth callback on http://localhost:53682/oauth2callback ...');
  });
}

main();
