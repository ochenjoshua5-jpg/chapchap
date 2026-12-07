#!/usr/bin/env bash
set -euo pipefail

python3 - <<'PY'
from pathlib import Path
import re
from urllib.parse import urlsplit

source = Path('src')
url_pattern = re.compile(r'https?://[^\s\"\'<>`]+', re.IGNORECASE)
blocked_host = re.compile(
    r'^(?:[a-z0-9-]+\.)*(?:bsky\.(?:app|social|network)|atproto\.com)$',
    re.IGNORECASE,
)
# Host fragments used in URL construction, host assignment, and XRPC transport
# destinations. Do not match SDK package names (@bsky.app/...) or lexicon
# namespaces/types (app.bsky.feed.post).
endpoint_context = re.compile(
    r'(?:fetch\s*\(|new\s+URL\s*\(|hostname\s*=|baseUrl\s*=|service\s*:|route\s*:|/xrpc/)',
    re.IGNORECASE,
)
blocked_tokens = re.compile(
    r'''(?ix)
    (?:public\.)?api\.bsky\.app
    |(?:[a-z0-9-]+\.)*bsky\.(?:app|social|network)
    |(?:[a-z0-9-]+\.)*atproto\.com
    |did:web:api\.bsky\.app
    |(?:media|video|video-cdn|k\.gifs|t\.gifs)\.bsky\.(?:app|network)
    '''
)
request_namespaces = re.compile(r'(?:chat|app)\.bsky\.[a-z0-9_.]+', re.IGNORECASE)
service_did = re.compile(r'did:plc:[a-z2-7]{20,}', re.IGNORECASE)
proxy_header = re.compile(r'''[\"']atproto-proxy[\"']''', re.IGNORECASE)
violations = []

for path in source.rglob('*'):
    if not path.is_file() or '__tests__' in path.parts or path.name.endswith(('.test.ts', '.test.tsx')):
        continue
    try:
        lines = path.read_text().splitlines()
    except (UnicodeDecodeError, OSError):
        continue
    for number, line in enumerate(lines, 1):
        urls = [match.group(0).rstrip('),;') for match in url_pattern.finditer(line)]
        bad_urls = [url for url in urls if blocked_host.fullmatch(urlsplit(url).hostname or '')]
        # This generated lexicon description is a documentation reference, not
        # an app request target. Keep this exception limited to that exact file/host.
        if path.as_posix() == 'src/lexicons/app/bsky/contact/importContacts.defs.ts':
            bad_urls = [url for url in bad_urls if (urlsplit(url).hostname or '').lower() != 'docs.bsky.app']
        # Catch URL construction from a host fragment (including interpolation)
        # only on networking/config lines to avoid fixtures and display copy.
        target_line = bool(endpoint_context.search(line))
        fragment = target_line and bool(blocked_tokens.search(line))
        xrpc = target_line and bool(request_namespaces.search(line))
        service_did_target = target_line and bool(service_did.search(line))
        proxy_header_target = bool(proxy_header.search(line))
        if bad_urls or (fragment and not urls) or xrpc or service_did_target or proxy_header_target:
            violations.append(f'{path}:{number}: {bad_urls[0] if bad_urls else line.strip()}')

if violations:
    print('\n'.join(violations))
    raise SystemExit('Forbidden Bluesky/atproto backend target found in production src.')
print('No Bluesky or atproto backend targets found in production src.')
PY
