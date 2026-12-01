# Nginx maintenance page

Generate an English and German maintenance response with Python 3.8 or newer.
Set the expected end to a future timestamp with seconds and an explicit UTC offset.

```bash
python3 -I -B scripts/release/maintenance-page.py --end "$MAINTENANCE_END" --output "$MAINTENANCE_INCLUDE"
```

Include the generated file inside a dedicated maintenance `server` block. Retain
the listen addresses, host names and TLS configuration, and remove the normal
application routes from the maintenance block. The include returns HTTP 503
with an absolute `Retry-After` date and `Cache-Control: no-store` on every path.
It declares server-level `add_header` directives. Reapply required headers from
normal ingress at the maintenance server level (for example, HSTS with `always`
on HTTPS) and verify them after loading the include.

Place the mode-0600 include in an operator-controlled directory readable by the
Nginx master. If using a container, mount the directory read-only so it can see
atomic file replacements. Keep the previous include until `nginx -t`, reload and
public readback pass. If any check fails, restore the previous include, validate,
reload and verify the previous maintenance response. Regenerate the same include and reload Nginx to revise the
estimate. Restore the original server configuration and reload to reopen ingress.

Run `python3 -I -B scripts/tests/maintenance-page-test.py -v` with Nginx on
`PATH` to exercise the generated response and live reload on localhost.
