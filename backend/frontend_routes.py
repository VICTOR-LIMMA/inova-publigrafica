"""URLs das seções que reutilizam o HTML principal, sem fallback para APIs."""

FRONTEND_PATHS = frozenset({
    "/", "/dashboard", "/financeiro", "/orcamentos", "/pedidos",
    "/venda-rapida", "/producao", "/agenda-pedidos", "/clientes",
    "/produtos", "/categorias", "/documentos-antigos", "/usuarios",
})


def is_frontend_path(path: str) -> bool:
    return (path.rstrip("/") or "/") in FRONTEND_PATHS
