"""Guarda a meta diária compartilhada do dashboard."""

VERSION = "016_dashboard_goal"
RUN_ON_POSTGRES = True


def upgrade(connection) -> None:
    connection.execute(
        "CREATE TABLE IF NOT EXISTS dashboard_configuracao ("
        "chave TEXT PRIMARY KEY, valor DOUBLE PRECISION NOT NULL CHECK (valor > 0))"
    )
    connection.execute(
        "INSERT INTO dashboard_configuracao (chave, valor) VALUES ('meta_diaria', 1000) "
        "ON CONFLICT (chave) DO NOTHING"
    )


def downgrade(connection) -> None:
    goal = connection.execute(
        "SELECT valor FROM dashboard_configuracao WHERE chave = 'meta_diaria'"
    ).fetchone()
    if goal and float(goal[0]) != 1000:
        raise ValueError("Volte a meta diária para R$ 1.000,00 antes de reverter esta migração.")
    connection.execute("DROP TABLE IF EXISTS dashboard_configuracao")
    connection.execute("DELETE FROM schema_migrations WHERE versao = ?", (VERSION,))
