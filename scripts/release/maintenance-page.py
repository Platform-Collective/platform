#!/usr/bin/env python3
# SPDX-License-Identifier: EPL-2.0

"""Generate a standalone Nginx maintenance response for a server block."""

import argparse
from datetime import datetime, timezone
from email.utils import format_datetime
import os
from pathlib import Path
import re
from tempfile import NamedTemporaryFile


def parse_end(value):
    date_time = r'[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}'
    offset = r'(Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])'
    if re.fullmatch(date_time + offset, value):
        try:
            return datetime.fromisoformat(value.replace('Z', '+00:00')).astimezone(timezone.utc)
        except (ValueError, OverflowError):
            pass
    raise argparse.ArgumentTypeError('use YYYY-MM-DDTHH:MM:SSZ or an explicit UTC offset')


def response(end):
    timestamp = end.isoformat(timespec='seconds')
    day = end.date().isoformat()
    clock = end.time().isoformat(timespec='seconds')
    page = f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Scheduled maintenance · Geplante Wartung</title>
<style>
:root {{ color-scheme: light dark; font: 100%/1.55 system-ui, sans-serif; }}
body {{ margin: 0; background: #f6f7fa; color: #202534; }}
main {{ max-width: 40rem; margin: auto; padding: clamp(1.5rem, 7vw, 6rem) 1.5rem; }}
h1, h2 {{ line-height: 1.15; letter-spacing: -0.025em; margin: 0 0 1rem; }}
h1 {{ font-size: clamp(2rem, 6vw, 3.25rem); }}
h2 {{ font-size: 1.5rem; }}
p {{ margin: 0 0 1rem; }}
time {{ display: block; font-weight: 650; font-variant-numeric: tabular-nums; }}
section {{ margin-top: 2rem; padding-top: 1.5rem; border-top: 1px solid #adb3c1; }}
@media (prefers-color-scheme: dark) {{
  body {{ background: #191c26; color: #f0f2f8; }}
  section {{ border-color: #616b80; }}
}}
</style>
</head>
<body>
<main>
<h1>Scheduled maintenance</h1>
<p>The service is temporarily unavailable. Please try again later.</p>
<p>Expected end <time datetime="{timestamp}">{day} at {clock} UTC</time></p>
<section lang="de" aria-labelledby="maintenance-de">
<h2 id="maintenance-de">Geplante Wartung</h2>
<p>Der Dienst ist vorübergehend nicht verfügbar. Bitte versuchen Sie es später erneut.</p>
<p>Voraussichtliches Ende <time datetime="{timestamp}">{end:%d.%m.%Y} um {clock} UTC</time></p>
</section>
</main>
</body>
</html>'''
    return (
        'types { }\n'
        'default_type text/html;\n'
        'charset utf-8;\n'
        'add_header Cache-Control "no-store" always;\n'
        f'add_header Retry-After "{format_datetime(end, usegmt=True)}" always;\n'
        f"return 503 '{page}';\n"
    )


def write_include(output, content):
    # Replace the entire response so the header and the visible estimate agree.
    with NamedTemporaryFile(dir=output.parent, mode='w', encoding='utf-8', delete=False) as pending:
        path = Path(pending.name)
        try:
            pending.write(content)
            pending.close()
            path.replace(output)
        finally:
            path.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--end', required=True, type=parse_end, help='expected maintenance end with UTC offset')
    parser.add_argument('--output', required=True, type=Path, help='generated include inside a protected directory')
    args = parser.parse_args()
    if args.end <= datetime.now(timezone.utc):
        parser.error('--end must be in the future')
    try:
        write_include(args.output, response(args.end))
    except OSError as error:
        parser.exit(os.EX_IOERR, f'Cannot write the maintenance include: {error.strerror}\n')


if __name__ == '__main__':
    main()
