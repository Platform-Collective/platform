#!/usr/bin/env python3
# SPDX-License-Identifier: EPL-2.0

from datetime import datetime, timedelta, timezone
from email.utils import format_datetime
from http.client import HTTPConnection
from pathlib import Path
import os
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
import unittest


GENERATOR = Path(__file__).resolve().parents[1] / 'release' / 'maintenance-page.py'
NGINX = os.environ.get('MAINTENANCE_TEST_NGINX', 'nginx')


class MaintenancePageTest(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.directory = Path(directory.name)
        self.include = self.directory / 'maintenance.conf'
        self.end = datetime.now(timezone.utc).replace(microsecond=0) + timedelta(days=1)

    def generate(self, end, check=True):
        return subprocess.run(
            [sys.executable, '-I', '-B', str(GENERATOR), '--end', end, '--output', str(self.include)],
            capture_output=True, check=check, timeout=5
        )

    def nginx(self, *args):
        return [NGINX, '-p', f'{self.directory}/', '-c', 'nginx.conf', *args]

    def stop_nginx(self, process):
        if process.poll() is None:
            process.terminate()
            process.wait(timeout=5)

    def request(self, method='GET', path='/workbench/example/issues/123'):
        connection = HTTPConnection('127.0.0.1', self.port, timeout=2)
        try:
            connection.request(method, path)
            response = connection.getresponse()
            return response.status, dict(response.getheaders()), response.read().decode('utf-8')
        finally:
            connection.close()

    def wait_until_served(self, retry_after=None):
        deadline = time.monotonic() + 5
        while True:
            try:
                response = self.request()
                if retry_after is None or response[1].get('Retry-After') == retry_after:
                    return response
            except ConnectionRefusedError:
                pass
            if time.monotonic() >= deadline:
                self.fail(f'Nginx did not serve the expected maintenance response; see {self.directory}/error.log')
            time.sleep(0.05)

    def assert_page(self, response, end):
        status, headers, body = response
        self.assertEqual(503, status)
        self.assertEqual('text/html; charset=utf-8', headers['Content-Type'])
        self.assertEqual('no-store', headers['Cache-Control'])
        self.assertEqual(format_datetime(end, usegmt=True), headers['Retry-After'])
        self.assertIn('<h1>Scheduled maintenance</h1>', body)
        self.assertIn('<section lang="de"', body)
        self.assertIn('Geplante Wartung</h2>', body)
        self.assertEqual(2, body.count(f'<time datetime="{end.isoformat()}">'))
        self.assertIn(f'{end:%Y-%m-%d} at {end:%H:%M:%S} UTC', body)
        self.assertIn(f'{end:%d.%m.%Y} um {end:%H:%M:%S} UTC', body)

    def test_invalid_and_elapsed_estimates_leave_active_include_untouched(self):
        self.generate(self.end.isoformat())
        before = self.include.read_bytes()
        elapsed = (self.end - timedelta(days=2)).isoformat()
        for value in ('2037-01-01T12:00:00', '2037-02-30T12:00:00Z', '2037-01-01T12:00:00+01:60',
                      '2037-01-01T12:00:00Z"; return 200;', elapsed):
            with self.subTest(value=value):
                self.assertEqual(2, self.generate(value, check=False).returncode)
                self.assertEqual(before, self.include.read_bytes())

    def test_maintenance_response_and_live_estimate_update(self):
        self.generate(self.end.astimezone(timezone(timedelta(hours=5, minutes=45))).isoformat())
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            self.port = sock.getsockname()[1]
        (self.directory / 'nginx.conf').write_text(
            'pid nginx.pid; error_log error.log; events {} '
            'http { access_log off; types { application/pdf pdf; } '
            'client_body_temp_path body; proxy_temp_path proxy; '
            'fastcgi_temp_path fastcgi; scgi_temp_path scgi; uwsgi_temp_path uwsgi; server { '
            f'listen 127.0.0.1:{self.port}; include maintenance.conf; '
            '} }', encoding='utf-8'
        )
        process = subprocess.Popen(self.nginx('-g', 'daemon off;'))
        self.addCleanup(self.stop_nginx, process)

        self.assert_page(self.wait_until_served(), self.end)
        self.assert_page(self.request('POST'), self.end)
        self.assert_page(self.request(path='/objects/attachment.pdf'), self.end)
        status, headers, body = self.request('HEAD')
        self.assertEqual(503, status)
        self.assertEqual(format_datetime(self.end, usegmt=True), headers['Retry-After'])
        self.assertEqual('', body)

        updated = self.end + timedelta(hours=1)
        self.generate(updated.isoformat().replace('+00:00', 'Z'))
        subprocess.run(self.nginx('-t'), check=True, timeout=5)
        subprocess.run(self.nginx('-s', 'reload'), check=True, timeout=5)
        self.assert_page(self.wait_until_served(format_datetime(updated, usegmt=True)), updated)
        self.assertIsNone(process.poll())


if __name__ == '__main__':
    unittest.main()
