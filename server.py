"""Ponto de entrada compatível do backend Publigraf."""

from backend.app import create_application


if __name__ == "__main__":
    application = create_application()
    server = application.create_server()
    print(f"Publigraf disponível em http://{application.settings.host}:{application.settings.port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServidor encerrado.")
    finally:
        server.server_close()
