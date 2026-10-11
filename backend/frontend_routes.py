"""URLs das seções que reutilizam o HTML principal, sem fallback para APIs."""

FRONTEND_PATHS = frozenset({
    "/", "/dashboard", "/financeiro", "/orcamentos", "/pedidos",
    "/venda-rapida", "/kanban", "/kanban-orcamentos", "/agenda-pedidos", "/clientes",
    "/produtos", "/categorias", "/documentos-antigos", "/usuarios",
})


def is_frontend_path(path: str) -> bool:
    return (path.rstrip("/") or "/") in FRONTEND_PATHS


def frontend_redirect(path: str, query: str = "") -> str | None:
    if path.rstrip("/") == "/producao":
        return "/kanban" + ("?" + query if query else "")
    return None
