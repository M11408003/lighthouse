                str(body.get("zoneText", "")),
                body.get("lat"),
                body.get("lng"),
            ),
            "/api/help/create": lambda: STATE.create_help(
                client_id,
                str(body.get("need", "")),
                str(body.get("landmark", "")),
                body.get("lat"),
                body.get("lng"),
            ),
            "/api/help/respond": lambda: STATE.respond_help(
                client_id,
                str(body.get("requestId", "")),
                str(body.get("action", "")),
            ),
            "/api/map/report": lambda: STATE.add_map_report(
                client_id,
                str(body.get("title", "")),
                str(body.get("category", "issue")),
                str(body.get("summary", "")),
            ),
        }

        handler = routes.get(parsed.path)
        if not handler:
            self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "not found"})
            return

        result = handler()
        self._send_json(HTTPStatus.OK, result)


def main() -> None:
    parser = argparse.ArgumentParser(description="Lighthouse 雙人即時互動伺服器")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8787)
    args = parser.parse_args()

    server = ThreadingHTTPServer((args.host, args.port), LighthouseHandler)
    print(f"Lighthouse server listening on http://{args.host}:{args.port}/", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
